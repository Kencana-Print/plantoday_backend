import { describe, it, expect, vi, beforeEach } from "vitest";
import path from "path";
import fs from "fs";
import sharp from "sharp";
import db from "../config/dbPenawaran";
import permintaanHargaService from "../services/permintaanHargaService";
import { uploadPermintaanHarga, UPLOAD_DIR } from "../middleware/uploadPermintaanHarga";

const dbProto = Object.getPrototypeOf(db);

describe("Audit & Fix Permintaan Harga Image Upload", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    describe("1. File Name Sanitization & Delete Consistency", () => {
        it("should sanitize '/' in nomor when deleting image", async () => {
            vi.spyOn(dbProto, "query").mockImplementation(async function (sql) {
                if (sql.includes("FROM tmintaharga WHERE mh_nomor")) {
                    return [
                        [
                            {
                                mh_nomor: "001/MH/2026",
                                mh_status: "BELUM",
                                mh_sal_kode: "SALES1",
                                user_create: "SALES1",
                            },
                        ],
                    ];
                }
                return [[]];
            });

            const existsSyncSpy = vi.spyOn(fs, "existsSync").mockReturnValue(true);
            vi.spyOn(fs.promises, "unlink").mockResolvedValue(undefined);

            const result = await permintaanHargaService.deletePermintaanHargaImage({
                nomor: "001/MH/2026",
                slot: "1",
                user: { salesKode: "SALES1" },
            });

            expect(result.status).toBe(200);
            expect(existsSyncSpy).toHaveBeenCalled();
            // Path should use sanitized filename: "001_MH_2026.jpg", NOT containing "/"
            const checkedPath = existsSyncSpy.mock.calls[0][0];
            expect(checkedPath).toBe(path.join(UPLOAD_DIR, "001_MH_2026.jpg"));
            expect(checkedPath).not.toContain("001/MH/2026");
        });

        it("menahan file di memori, tidak langsung menulis ke folder", () => {
            expect(uploadPermintaanHarga.storage.constructor.name).toBe("MemoryStorage");
        });
    });

    describe("2. Copy Image uses UPLOAD_DIR (not uploads/mintaharga)", () => {
        it("should clone image files from UPLOAD_DIR when copying permintaan harga", async () => {
            vi.spyOn(dbProto, "query").mockImplementation(async function (sql) {
                if (sql.includes("SELECT * FROM tmintaharga WHERE mh_nomor = ?")) {
                    return [
                        [
                            {
                                mh_nomor: "MH.2026.0001",
                                mh_tanggal: "2026-05-18",
                                mh_sal_kode: "SALES1",
                                mh_status: "BELUM",
                            },
                        ],
                    ];
                }
                return [[]];
            });

            const mockConn = {
                query: vi.fn().mockImplementation((sql) => {
                    if (sql.includes("SELECT IFNULL(MAX(RIGHT(mh_nomor,4)),0) AS jumlah")) {
                        return [[{ jumlah: 1 }]];
                    }
                    if (sql.includes("SELECT mh_nomor FROM tmintaharga WHERE mh_nomor = ?")) {
                        return [[]];
                    }
                    if (sql.includes("INSERT INTO tmintaharga")) {
                        return [{ affectedRows: 1 }];
                    }
                    return [[]];
                }),
                beginTransaction: vi.fn().mockResolvedValue(undefined),
                commit: vi.fn().mockResolvedValue(undefined),
                rollback: vi.fn().mockResolvedValue(undefined),
                release: vi.fn().mockResolvedValue(undefined),
            };
            vi.spyOn(dbProto, "getConnection").mockResolvedValue(mockConn);

            const accessSpy = vi.spyOn(fs.promises, "access").mockResolvedValue(undefined);
            const copyFileSpy = vi.spyOn(fs.promises, "copyFile").mockResolvedValue(undefined);

            const result = await permintaanHargaService.copyPermintaanHarga({
                nomor: "MH.2026.0001",
                user: { salesKode: "SALES1" },
            });

            expect(result.status).toBe(201);
            expect(accessSpy).toHaveBeenCalled();
            // Source and destination should be inside UPLOAD_DIR, not "uploads/mintaharga"
            const src1 = accessSpy.mock.calls[0][0];
            expect(src1).toBe(path.join(UPLOAD_DIR, "MH.2026.0001.jpg"));
            expect(src1).not.toContain(path.join("uploads", "mintaharga"));
        });
    });

    describe("3. Base64 Upload sanitizes '/' and uses .rotate()", () => {
        it("should sanitize '/' in nomor and save file in UPLOAD_DIR", async () => {
            vi.spyOn(dbProto, "query").mockImplementation(async function (sql) {
                if (sql.includes("FROM tmintaharga WHERE mh_nomor")) {
                    return [
                        [
                            {
                                mh_nomor: "001/MH/2026",
                                mh_status: "BELUM",
                                mh_sal_kode: "SALES1",
                                user_create: "SALES1",
                            },
                        ],
                    ];
                }
                return [[]];
            });

            const writeFileSpy = vi.spyOn(fs.promises, "writeFile").mockResolvedValue(undefined);

            const testBuffer = await sharp({
                create: {
                    width: 1,
                    height: 1,
                    channels: 3,
                    background: { r: 255, g: 0, b: 0 },
                },
            })
                .jpeg()
                .toBuffer();
            const validBase64 = `data:image/jpeg;base64,${testBuffer.toString("base64")}`;

            const result = await permintaanHargaService.uploadPermintaanHargaImageBase64({
                nomor: "001/MH/2026",
                slot: "1",
                dataUrl: validBase64,
                user: { salesKode: "SALES1" },
            });

            expect(result.status).toBe(200);
            expect(writeFileSpy).toHaveBeenCalled();
            const savedPath = writeFileSpy.mock.calls[0][0];
            expect(savedPath).toBe(path.join(UPLOAD_DIR, "001_MH_2026.jpg"));
            expect(savedPath).not.toContain("001/MH/2026");
        });
    });

    describe("4. Upload aman dan selaras dengan Manksi", () => {
        const record = (extra = {}) => ({
            mh_nomor: "MH.2026.0001",
            mh_status: "BELUM",
            mh_sal_kode: "SALES1",
            user_create: "SALES1",
            ...extra,
        });
        const mockRecord = (row) =>
            vi.spyOn(dbProto, "query").mockImplementation(async (sql) => {
                if (sql.includes("FROM tmintaharga WHERE mh_nomor")) return [[row]];
                if (sql.includes("FROM tpraorder_gambar")) {
                    return [[{ prog_file_path: "/file-gambar/praorder/PRO-1-1.jpg" }]];
                }
                return [[]];
            });
        const upload = (buffer, user = { salesKode: "SALES1" }) =>
            permintaanHargaService.uploadPermintaanHargaImage({
                nomor: "MH.2026.0001",
                slot: "1",
                file: { buffer },
                user,
            });
        const transparentPng = () =>
            sharp({
                create: { width: 4, height: 4, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
            })
                .png()
                .toBuffer();

        it("tidak menulis file bila bukan pemilik", async () => {
            mockRecord(record({ mh_sal_kode: "LAIN", user_create: "LAIN" }));
            const write = vi.spyOn(fs.promises, "writeFile").mockResolvedValue(undefined);
            const result = await upload(await transparentPng(), { jabatan: "SALES", salesKode: "SALES1" });
            expect(result.status).toBe(403);
            expect(write).not.toHaveBeenCalled();
        });

        it("menolak file yang bukan gambar", async () => {
            mockRecord(record());
            const write = vi.spyOn(fs.promises, "writeFile").mockResolvedValue(undefined);
            const result = await upload(Buffer.from("bukan gambar"));
            expect(result.status).toBe(400);
            expect(write).not.toHaveBeenCalled();
        });

        it("memberi latar putih pada PNG transparan dan menyimpan JPEG", async () => {
            mockRecord(record());
            const write = vi.spyOn(fs.promises, "writeFile").mockResolvedValue(undefined);
            const result = await upload(await transparentPng());
            expect(result.status).toBe(200);
            const [target, buffer] = write.mock.calls[0];
            expect(target).toBe(path.join(UPLOAD_DIR, "MH.2026.0001.jpg"));
            const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
            expect(info.channels).toBe(3);
            expect(data[0]).toBeGreaterThan(250);
        });

        it("tidak lagi punya endpoint upload internal tanpa cek hak", () => {
            const router = require("../routes/permintaanHargaRoute");
            const paths = router.stack.map((layer) => layer.route?.path).filter(Boolean);
            expect(paths.filter((p) => p.includes("internal"))).toEqual([]);
            expect(paths).toContain("/permintaan-harga/:nomor/gambar-base64/:slot");
        });

        it("menyalin foto Pra Order tanpa menimpa saat baru ditautkan", async () => {
            mockRecord(record({ mh_pro_nomor: "" }));
            const copy = vi.spyOn(fs.promises, "copyFile").mockResolvedValue(undefined);
            await permintaanHargaService.copyPraOrderImage("PRO-1", "MH.2026.0001");
            expect(copy).toHaveBeenCalledWith(
                path.join(UPLOAD_DIR, "..", "praorder", "PRO-1-1.jpg"),
                path.join(UPLOAD_DIR, "MH.2026.0001.jpg"),
                fs.constants.COPYFILE_EXCL,
            );
        });
    });
});
