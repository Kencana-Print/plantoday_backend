import { describe, it, expect, afterAll, vi } from "vitest";
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const request = require("supertest");

const db = require("../config/dbPenawaran");
const { serveSignedImage } = require("../utils/signedImage");
const { getPermintaanHargaDetail } = require("../services/permintaanHargaService");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mh-cabang-"));
process.env.JWT_SECRET = "test-secret";
process.env.IMAGE_PUBLIC_DIR = dir;
fs.mkdirSync(path.join(dir, "P01", "mintaharga"), { recursive: true });
fs.writeFileSync(path.join(dir, "P01", "mintaharga", "MH-LAMA.jpg"), "foto-lama");

vi.spyOn(db, "query").mockImplementation(async (sql, params) =>
    sql.includes("FROM tmintaharga h") ? [[{ mh_nomor: params[0] }]] : [[]],
);

const app = express();
app.get("/api/gambar", serveSignedImage);

const detail = (nomor) =>
    getPermintaanHargaDetail({ managerRole: true, nomor, reqOrigin: "https://api.test" });

afterAll(() => {
    delete process.env.IMAGE_PUBLIC_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
});

describe("foto lama di folder cabang", () => {
    it("memberi URL bertanda tangan yang menyajikan file", async () => {
        const row = await detail("MH-LAMA");
        expect(row.gambar_1_url).toMatch(/^https:\/\/api\.test\/api\/gambar\?/);
        const res = await request(app).get(row.gambar_1_url.replace("https://api.test", ""));
        expect(res.body.toString()).toBe("foto-lama");
    });

    it("tetap kosong bila tidak ada file", async () => {
        expect((await detail("MH-KOSONG")).gambar_1_url).toBe("");
    });
});
