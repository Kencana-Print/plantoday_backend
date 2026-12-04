import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const request = require("supertest");
const jwt = require("jsonwebtoken");

const dbMain = require("../config/dbMain");
const penawaranService = require("../services/penawaranService");
const { buildImageUrl, serveSignedImage, assertSafeSegment } = require("../utils/signedImage");

let dir;
const app = express();

beforeAll(() => {
    process.env.JWT_SECRET = "test-secret";
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "gambar-"));
    process.env.IMAGE_PUBLIC_DIR = dir;
    fs.mkdirSync(path.join(dir, "P01", "map"), { recursive: true });
    fs.writeFileSync(path.join(dir, "P01", "map", "MAP-X.jpg"), "gambar-map");

    vi.spyOn(dbMain, "query").mockResolvedValue([
        [{ id: 1, kar_nama: "A", kar_jabatan: "MANAGER", kar_cabang: "", kar_nik: "" }],
    ]);
    const dbPenawaran = require("../config/dbPenawaran");
    vi.spyOn(dbPenawaran, "query").mockResolvedValue([[]]);
    vi.spyOn(penawaranService, "ensurePenawaranSchema").mockResolvedValue({ ready: true });
    vi.spyOn(penawaranService, "getPenawaranDetail").mockImplementation(async ({ nomor }) => ({ nomor }));

    app.get("/api/gambar", serveSignedImage);
    app.use("/api", require("../routes/penawaranRoute"));
});

afterAll(() => {
    delete process.env.IMAGE_PUBLIC_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
});

describe("GET /api/gambar", () => {
    it("menyajikan kandidat pertama yang ada", async () => {
        const res = await request(app).get(buildImageUrl(["P01/SO-X.jpg", "P01/map/MAP-X.jpg"]));
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toContain("image/jpeg");
        expect(res.body.toString()).toBe("gambar-map");
    });

    it("menolak URL yang diubah", async () => {
        const url = buildImageUrl(["P01/SO-X.jpg"]).replace("SO-X", "SO-Y");
        expect((await request(app).get(url)).status).toBe(403);
    });

    it("404 bila tidak ada gambar", async () => {
        expect((await request(app).get(buildImageUrl(["P01/SO-TIDAK-ADA.jpg"]))).status).toBe(404);
    });

    it("menolak path traversal saat upload", () => {
        expect(() => assertSafeSegment("../../etc", "Cabang")).toThrow();
        expect(assertSafeSegment("HO-", "Cabang")).toBe("HO-");
    });
});

describe("Rute penawaran bernomor slash", () => {
    const get = (url) =>
        request(app).get(url).set("Authorization", `Bearer ${jwt.sign({ id: 1 }, "test-secret")}`);

    it.each(["01132%2FJA%2F2026", "01132/JA/2026"])("detail %s", async (nomor) => {
        const res = await get(`/api/penawaran/${nomor}`);
        expect(res.body.data).toEqual({ nomor: "01132/JA/2026" });
    });

    it("activity-logs tidak tertelan rute detail", async () => {
        penawaranService.getPenawaranDetail.mockClear();
        await get("/api/penawaran/01132%2FJA%2F2026/activity-logs");
        expect(penawaranService.getPenawaranDetail).not.toHaveBeenCalled();
    });
});
