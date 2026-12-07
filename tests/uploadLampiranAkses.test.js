import { describe, it, expect, vi, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import db from "../config/dbPenawaran";
import mapController from "../controllers/mapController";
import soController from "../controllers/salesOrderController";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lampiran-"));
process.env.IMAGE_PUBLIC_DIR = path.join(dir, "images");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const upload = async (controller, body, row) => {
    vi.spyOn(Object.getPrototypeOf(db), "query").mockResolvedValue([row ? [row] : []]);
    const temp = path.join(dir, `temp-${Math.random()}.png`);
    await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } })
        .png()
        .toFile(temp);
    const res = { status: vi.fn(() => res), json: vi.fn(() => res) };
    await controller.uploadImage(
        {
            file: { path: temp, mimetype: "image/png" },
            body,
            user: { id: 7, nama: "SALES A", sales_kode: "S-A" },
        },
        res,
    );
    return { status: res.status.mock.calls[0][0], tempMasihAda: fs.existsSync(temp) };
};

const cases = [
    ["MAP", mapController, { mapNomor: "MAP-1", type: "ACC" }, "P01/map/MAP-1-acc.jpg"],
    ["SO", soController, { spkNomor: "SO-1", type: "ACC" }, "P01/SO-1-acc.jpg"],
];

describe.each(cases)("upload lampiran %s", (_, controller, body, file) => {
    const target = path.join(dir, "images", file);

    it("menolak dokumen sales lain dan dokumen yang tidak ada", async () => {
        const lain = { cabang: "P01", salesKode: "S-B", userCreate: "SALES B" };
        expect(await upload(controller, body, lain)).toEqual({ status: 403, tempMasihAda: false });
        expect(await upload(controller, body, null)).toEqual({ status: 404, tempMasihAda: false });
        expect(fs.existsSync(target)).toBe(false);
    });

    it("menyimpan milik sendiri ke cabang dari database, bukan dari klien", async () => {
        const sendiri = { cabang: "P01", salesKode: "S-A", userCreate: "X" };
        const result = await upload(controller, { ...body, cabang: "P99" }, sendiri);
        expect(result.status).toBe(200);
        expect(fs.existsSync(target)).toBe(true);
    });
});
