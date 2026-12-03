import { describe, it, expect, vi, afterEach } from "vitest";
const db = require("../config/dbPenawaran");
const lookupService = require("../services/lookupService");
const lookupController = require("../controllers/lookupController");
const lookupRoute = require("../routes/lookupRoute");

afterEach(() => {
    vi.restoreAllMocks();
});

const createRes = () => {
    const res = {};
    res.status = vi.fn().mockReturnValue(res);
    res.json = vi.fn().mockReturnValue(res);
    return res;
};

describe("Lookup Service - Divisi 3 & 6 Exclusion & User Login Filter", () => {
    it("getDivisi excludes divisions 0, 3, 6", async () => {
        const spy = vi.spyOn(db, "query").mockResolvedValueOnce([[{ kode: 1, nama: "MMT" }]]);
        const res = await lookupService.getDivisi();
        expect(res).toEqual([{ kode: 1, nama: "MMT" }]);
        expect(spy.mock.calls[0][0]).toContain("NOT IN (0, 3, 6)");
    });

    it("searchJenisOrder returns empty for excluded divisions 3 and 6", async () => {
        const spy = vi.spyOn(db, "query");
        expect(await lookupService.searchJenisOrder("3")).toEqual({ items: [] });
        expect(await lookupService.searchJenisOrder("6")).toEqual({ items: [] });
        expect(spy).not.toHaveBeenCalled();
    });

    it("getSales filters by logged-in sales for non-manager and opens all for manager", async () => {
        const spy = vi.spyOn(db, "query")
            .mockResolvedValueOnce([[{ sal_kode: "SL01", sal_nama: "Budi" }]])
            .mockResolvedValueOnce([[{ sal_kode: "SL01" }, { sal_kode: "SL02" }]]);

        const nonMgr = await lookupService.getSales({ isManager: false, salesKode: "SL01", userNama: "Budi" });
        expect(nonMgr).toHaveLength(1);
        expect(spy.mock.calls[0][0]).toContain("sal_kode = ?");
        expect(spy.mock.calls[0][1]).toEqual(["SL01"]);

        const mgr = await lookupService.getSales({ isManager: true, salesKode: "SL01", userNama: "Manager" });
        expect(mgr).toHaveLength(2);
        expect(spy.mock.calls[1][0]).not.toContain("sal_kode = ?");
    });

    it("searchMintaHarga excludes divisi 3 & 6 and enforces user scope for non-manager", async () => {
        const spy = vi.spyOn(db, "query")
            .mockResolvedValueOnce([[{ total: 1 }]])
            .mockResolvedValueOnce([[{ Nomor: "MH-01" }]]);

        const res = await lookupService.searchMintaHarga("spanduk", "C001", 1, 20, {
            isManager: false,
            salesKode: "SL01",
            userNama: "Budi",
        });

        expect(res.items).toEqual([{ Nomor: "MH-01" }]);
        const sql = spy.mock.calls[0][0];
        const params = spy.mock.calls[0][1];
        expect(sql).toContain("UPPER(COALESCE(m.mh_status, '')) = 'DONE'");
        expect(sql).toContain("NOT IN (3, 6)");
        expect(sql).toContain("m.mh_sal_kode = ?");
        expect(params).toContain("SL01");
        expect(params).toContain("Budi");
        expect(params).toContain("C001");
    });

    it("searchPenawaran blocks non-manager without sales/user identity via 1 = 0", async () => {
        const spy = vi.spyOn(db, "query")
            .mockResolvedValueOnce([[{ total: 0 }]])
            .mockResolvedValueOnce([[]]);

        await lookupService.searchPenawaran("", "", 1, 50, {
            isManager: false,
            salesKode: "",
            userNama: "",
        });

        const countSql = spy.mock.calls[0][0];
        const listSql = spy.mock.calls[1][0];
        expect(countSql).toContain("1 = 0");
        expect(countSql).toContain("NOT IN (3, 6)");
        expect(listSql).toContain("AS is_approved");
        expect(listSql).toContain("AS has_open_item");
    });

    it("searchPenawaran returns per-item status aggregates and MAP usage flag", async () => {
        const spy = vi.spyOn(db, "query")
            .mockResolvedValueOnce([[{ total: 1 }]])
            .mockResolvedValueOnce([[{
                pen_nomor: "PEN-01",
                open_count: 0,
                close_count: 2,
                batal_count: 0,
                total_count: 2,
                has_open_item: 0,
                used_by_map: 1,
                map_nomor: "MAP-01",
            }]]);

        const res = await lookupService.searchPenawaran("", "", 1, 50, { isManager: true });

        const listSql = spy.mock.calls[1][0];
        expect(listSql).toContain("AS open_count");
        expect(listSql).toContain("AS close_count");
        expect(listSql).toContain("AS batal_count");
        expect(listSql).toContain("AS total_count");
        expect(listSql).toContain("AS used_by_map");
        expect(listSql).toContain("AS map_nomor");
        // CLOSE dan BATAL harus dihitung terpisah, bukan digabung.
        expect(listSql).toContain("= 'CLOSE'");
        expect(listSql).toContain("= 'BATAL'");
        expect(listSql).toContain("tmemospk");
        expect(res.items[0].used_by_map).toBe(1);
        expect(res.items[0].map_nomor).toBe("MAP-01");
    });

    it("searchPenawaranDetail checks penawaran ownership via user scope", async () => {
        const spy = vi.spyOn(db, "query").mockResolvedValueOnce([[{ id: 1, Nama: "Banner", Status: "" }]]);
        const res = await lookupService.searchPenawaranDetail("PEN-01", {
            isManager: false,
            salesKode: "SL02",
            userNama: "Ani",
        });

        expect(res.items).toHaveLength(1);
        const sql = spy.mock.calls[0][0];
        expect(sql).toContain("h.pen_sal_kode = ?");
        expect(sql).toContain("AS Status");
        expect(spy.mock.calls[0][1]).toEqual(["PEN-01", "SL02", "Ani"]);
    });

    it("searchMapGarmen returns empty when requested divisi only has 3 or 6", async () => {
        const spy = vi.spyOn(db, "query");
        const res = await lookupService.searchMapGarmen("", "", "", "3,6", false, {
            isManager: true,
        });
        expect(res).toEqual({ items: [] });
        expect(spy).not.toHaveBeenCalled();
    });

    it("searchMapGarmen enforces user login filter, closed filter, and excludes 3 & 6", async () => {
        const spy = vi.spyOn(db, "query").mockResolvedValueOnce([[{ Nomor: "MAP-01" }]]);
        const res = await lookupService.searchMapGarmen("kaos", "C001", "KP", "1,4", false, {
            isManager: false,
            salesKode: "SL01",
            userNama: "Budi",
        });
        expect(res.items).toEqual([{ Nomor: "MAP-01" }]);
        const sql = spy.mock.calls[0][0];
        expect(sql).toContain("NOT IN (3, 6)");
        expect(sql).toContain("mspk_close = 'N'");
        expect(sql).toContain("mspk_sal_kode = ?");
    });

    it("searchSpk excludes divisi 3 & 6 and filters by user for non-manager", async () => {
        const spy = vi.spyOn(db, "query");
        const blocked = await lookupService.searchSpk("", 1, 50, "so", { divisi: "3,6" }, { isManager: true });
        expect(blocked).toEqual({ items: [], total: 0, page: 1, limit: 50 });
        expect(spy).not.toHaveBeenCalled();

        spy.mockResolvedValueOnce([[{ total: 1 }]]).mockResolvedValueOnce([[{ Nomor: "SO-01" }]]);
        const ok = await lookupService.searchSpk("SPK", 1, 20, "so", { divisi: "1,3" }, {
            isManager: false,
            salesKode: "SL01",
            userNama: "Budi",
        });
        expect(ok.items).toEqual([{ Nomor: "SO-01" }]);
        expect(spy.mock.calls[0][0]).toContain("Divisi NOT IN (3, 6)");
        expect(spy.mock.calls[0][0]).toContain("SalKode = ?");
    });

    it("searchSpkProduksi, searchMppb, searchSjMemo, getHistoryAlokasi include user filter & divisi exclusion", async () => {
        const spy = vi.spyOn(db, "query")
            .mockResolvedValue([[{ total: 0 }]]);

        await lookupService.searchSpkProduksi("MAP", 1, 20, { isManager: false, salesKode: "SL01", userNama: "Budi" });
        expect(spy.mock.calls[0][0]).toContain("Divisi NOT IN (3, 6)");
        expect(spy.mock.calls[0][0]).toContain("SalKode = ?");

        spy.mockClear();
        await lookupService.searchMppb("MPB", 1, 20, { isManager: false, salesKode: "SL01", userNama: "Budi" });
        expect(spy.mock.calls[0][0]).toContain("mpb_divisi, 0) NOT IN (3, 6)");
        expect(spy.mock.calls[0][0]).toContain("p.pen_sal_kode = ?");

        spy.mockClear();
        await lookupService.searchSjMemo("SJ", 1, 20, { isManager: false, salesKode: "SL01", userNama: "Budi" });
        expect(spy.mock.calls[0][0]).toContain("mx.mspk_divisi IN (3, 6)");
        expect(spy.mock.calls[0][0]).toContain("mu.mspk_sal_kode = ?");

        spy.mockClear();
        await lookupService.getHistoryAlokasi("C001", 1, 20, { isManager: false, salesKode: "SL01", userNama: "Budi" });
        expect(spy.mock.calls[0][0]).toContain("s.spk_divisi NOT IN (3, 6)");
        expect(spy.mock.calls[0][0]).toContain("so.so_divisi NOT IN (3, 6)");
        expect(spy.mock.calls[0][0]).toContain("s.spk_sal_kode = ?");
    });

    it("getSetoranPembayaranLookup requires cus_kode", async () => {
        await expect(lookupService.getSetoranPembayaranLookup("")).rejects.toThrow(
            "Customer harus dipilih terlebih dahulu.",
        );
    });
});

describe("Lookup Controller & Routes", () => {
    it("lookupController passes authenticated user context to service", async () => {
        const spy = vi.spyOn(lookupService, "searchMintaHarga").mockResolvedValueOnce({ items: [], total: 0 });
        const req = {
            query: { q: "test", custKode: "C001" },
            user: { jabatan: "SALES", sales_kode: "SL01", nama: "Budi" },
        };
        const res = createRes();

        await lookupController.searchMintaHarga(req, res);

        expect(spy).toHaveBeenCalledWith(
            "test",
            "C001",
            1,
            50,
            { isManager: false, salesKode: "SL01", userNama: "Budi" },
        );
        expect(res.status).toHaveBeenCalledWith(200);
    });

    it("lookupController validates required parameters", async () => {
        const res1 = createRes();
        await lookupController.searchPenawaranDetail({ query: {}, user: {} }, res1);
        expect(res1.status).toHaveBeenCalledWith(400);

        const res2 = createRes();
        await lookupController.getSetoranPembayaranLookup({ query: {}, user: {} }, res2);
        expect(res2.status).toHaveBeenCalledWith(400);
    });

    it("lookupRoute registers all MAP & SO search modal endpoints", () => {
        const paths = lookupRoute.stack
            .filter((layer) => layer.route)
            .map((layer) => layer.route.path);

        const expected = [
            "/perusahaan",
            "/customer",
            "/sales",
            "/divisi",
            "/jenis-order",
            "/cabang-pabrik",
            "/workshop",
            "/kepentingan-spk",
            "/ket-po",
            "/minta-harga",
            "/penawaran",
            "/penawaran-detail",
            "/spk-produksi",
            "/map-garmen",
            "/map-garmen/validate/:nomor",
            "/spk",
            "/mppb",
            "/sj-memo",
            "/sj-memo-map-list",
            "/sj-memo-by-map",
            "/inv-dc",
            "/history-alokasi",
            "/setoran-pembayaran",
        ];

        for (const p of expected) {
            expect(paths).toContain(p);
        }
    });
});
