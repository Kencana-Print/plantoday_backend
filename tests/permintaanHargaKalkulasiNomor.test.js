import { describe, it, expect, vi } from "vitest";
import db from "../config/dbPenawaran";
import permintaanHargaService from "../services/permintaanHargaService";

describe("kalkulasi saat membuat permintaan harga", () => {
    it("tidak pernah bernomor kosong dan tidak mewarisi sisa nomor MH lama", async () => {
        const queries = [];
        const conn = {
            query: vi.fn(async (sql, params) => {
                queries.push({ sql, params });
                return [[]];
            }),
            beginTransaction: vi.fn(),
            commit: vi.fn(),
            rollback: vi.fn(),
            release: vi.fn(),
        };
        vi.spyOn(Object.getPrototypeOf(db), "getConnection").mockResolvedValue(conn);
        vi.spyOn(Object.getPrototypeOf(db), "query").mockResolvedValue([[]]);

        // Harga pengajuan saja, tanpa harga kalkulasi: dulu tersimpan dengan kal_nomor ''.
        const result = await permintaanHargaService.createPermintaanHarga({
            body: {
                mh_tanggal: "2026-12-07",
                mh_divisi: 4,
                mh_cus_nama: "Tes",
                mh_nama: "tes mh",
                mh_jmlorder: 10,
                mh_harga: 60000,
                mh_harga_kalkulasi: 0,
                sales_kode: "S1",
            },
            user: { username: "tes", sales_kode: "S1" },
        });

        expect(result.status).toBe(201);
        const unlink = queries.findIndex((q) => q.sql.includes("SET kal_mh_nomor = ''"));
        const insert = queries.findIndex(
            (q) => q.sql.includes("INSERT INTO") && q.sql.includes("tkalkulasi_hdr"),
        );
        expect(unlink).toBeGreaterThanOrEqual(0);
        expect(unlink).toBeLessThan(insert);
        expect(queries[insert].params[0]).toMatch(/^KALS-\d{8}$/);
    });
});
