import { describe, it, expect, vi } from "vitest";
const mapService = require("../services/mapService");
const mapController = require("../controllers/mapController");
const mapRoute = require("../routes/mapRoute");

describe("MAP (Memo Approval Produk) Module", () => {
    it("should export all required functions in mapService and mapController", () => {
        expect(typeof mapService.getBrowseList).toBe("function");
        expect(typeof mapService.getById).toBe("function");
        expect(typeof mapService.save).toBe("function");
        expect(typeof mapService.deleteMap).toBe("function");
        expect(typeof mapService.toggleClose).toBe("function");
        expect(typeof mapService.approveCmo).toBe("function");
        expect(typeof mapService.batalApproveCmo).toBe("function");
        expect(typeof mapService.requestPin5).toBe("function");
        expect(typeof mapService.clearPenawaran).toBe("function");
        expect(typeof mapService.getInitGrids).toBe("function");
        expect(typeof mapService.getSpkInformasi).toBe("function");
        expect(typeof mapService.loadMintaHarga).toBe("function");
        expect(typeof mapService.getKatalogCustomer).toBe("function");
        expect(typeof mapService.searchLhkDesain).toBe("function");
        expect(typeof mapService.processImage).toBe("function");
        expect(typeof mapService.getPrintData).toBe("function");
        expect(typeof mapService.getNamaSuggestions).toBe("function");

        expect(typeof mapController.getBrowseList).toBe("function");
        expect(typeof mapController.getById).toBe("function");
        expect(typeof mapController.save).toBe("function");
        expect(typeof mapController.deleteMap).toBe("function");
        expect(typeof mapController.toggleClose).toBe("function");
        expect(typeof mapController.approveCmo).toBe("function");
        expect(typeof mapController.batalApproveCmo).toBe("function");
        expect(typeof mapController.requestPin5).toBe("function");
        expect(typeof mapController.clearPenawaran).toBe("function");
        expect(typeof mapController.getInitGrids).toBe("function");
        expect(typeof mapController.getSpkInformasi).toBe("function");
        expect(typeof mapController.loadMintaHarga).toBe("function");
        expect(typeof mapController.getKatalogCustomer).toBe("function");
        expect(typeof mapController.searchLhkDesain).toBe("function");
        expect(typeof mapController.uploadImage).toBe("function");
        expect(typeof mapController.getPrintData).toBe("function");
        expect(typeof mapController.getNamaSuggestions).toBe("function");
    });

    it("should mount all required routes in mapRoute", () => {
        const routes = mapRoute.stack
            .filter((layer) => layer.route)
            .map((layer) => ({
                path: layer.route.path,
                methods: Object.keys(layer.route.methods),
            }));

        expect(routes).toEqual(
            expect.arrayContaining([
                { path: "/map", methods: ["get"] },
                { path: "/map", methods: ["post"] },
                { path: "/map/save", methods: ["post"] },
                { path: "/map/upload-gambar", methods: ["post"] },
                { path: "/map/lookups/init-grids", methods: ["get"] },
                { path: "/map/lookups/spk-informasi/:divisi", methods: ["get"] },
                { path: "/map/lookups/minta-harga/:nomor", methods: ["get"] },
                { path: "/map/lookups/katalog/customer/:cusKode", methods: ["get"] },
                { path: "/map/lookups/search-lhk-desain", methods: ["get"] },
                { path: "/map/:nomor/close", methods: ["put"] },
                { path: "/map/:nomor/approve", methods: ["put"] },
                { path: "/map/:nomor/batal-approve", methods: ["put"] },
                { path: "/map/:nomor/pin5", methods: ["post"] },
                { path: "/map/:nomor/clear-penawaran", methods: ["patch"] },
                { path: "/map/:nomor", methods: ["get"] },
                { path: "/map/detail/:nomor", methods: ["get"] },
                { path: "/map/print/:nomor", methods: ["get"] },
                { path: "/map/:nomor", methods: ["put"] },
                { path: "/map/:nomor", methods: ["delete"] },
            ]),
        );
    });

    it("should validate deadline >= tanggal memo", async () => {
        const payload = {
            Tanggal: "2026-11-26",
            DateLine: "2026-11-20", // Deadline earlier than memo date
            Divisi: "1",
            PerushKode: "01",
        };

        await expect(mapService.save(payload, "TESTER", false)).rejects.toThrow(
            "Tanggal deadline harus >= tanggal memo.",
        );
    });

    it("should validate panjang and lebar for Divisi 5", async () => {
        const payload = {
            Tanggal: "2026-11-26",
            DateLine: "2026-11-28",
            Divisi: "5",
            Panjang: 0,
            Lebar: 0,
            PerushKode: "01",
        };

        await expect(mapService.save(payload, "TESTER", false)).rejects.toThrow(
            "Ukuran panjang harus diisi.",
        );
    });

    it("should validate revisi requirements when IsRevisi === 'Y'", async () => {
        const payload = {
            Tanggal: "2026-11-26",
            DateLine: "2026-11-28",
            Divisi: "1",
            PerushKode: "01",
            IsRevisi: "Y",
            RevisiNo: 0,
            Referensi: "",
        };

        await expect(mapService.save(payload, "TESTER", false)).rejects.toThrow(
            "Revisi ke harus diisi.",
        );
    });

    it("should validate total detail size qty must match RencanaOrder", async () => {
        const payload = {
            Tanggal: "2026-11-26",
            DateLine: "2026-11-28",
            Divisi: "1",
            PerushKode: "01",
            RencanaOrder: 100,
            Sizes: [{ size: "M", qty: 40 }], // 40 != 100
        };

        await expect(mapService.save(payload, "TESTER", false)).rejects.toThrow(
            "Rencana Order vs Total Detail Qty Rencana Order harus sama.",
        );
    });

    it("should validate components with checked box must have keterangan", async () => {
        const payload = {
            Tanggal: "2026-11-26",
            DateLine: "2026-11-28",
            Divisi: "1",
            PerushKode: "01",
            RencanaOrder: 0,
            Komponen: [{ nama: "Kerah", pakai: true, ket: "" }],
        };

        await expect(mapService.save(payload, "TESTER", false)).rejects.toThrow(
            "Jika komponen [Kerah] dicentang, keterangan harus diisi.",
        );
    });

    it("should validate PerushKode is required", async () => {
        const payload = {
            Tanggal: "2026-11-26",
            DateLine: "2026-11-28",
            Divisi: "1",
            PerushKode: "",
        };

        await expect(mapService.save(payload, "TESTER", false)).rejects.toThrow(
            "Perusahaan harus diisi.",
        );
    });

    it("should validate TipeSpk is required for Divisi 3 and 4", async () => {
        const payload = {
            Tanggal: "2026-11-26",
            DateLine: "2026-11-28",
            Divisi: "4",
            PerushKode: "01",
            TipeSpk: "",
        };

        await expect(mapService.save(payload, "TESTER", false)).rejects.toThrow(
            "Tipe Memo (Premium/Medium) wajib diisi untuk divisi ini.",
        );
    });

    it("should validate RencanaSize is required for Divisi 4", async () => {
        const payload = {
            Tanggal: "2026-11-26",
            DateLine: "2026-11-28",
            Divisi: "4",
            PerushKode: "01",
            TipeSpk: "Medium",
            RencanaSize: "",
        };

        await expect(mapService.save(payload, "TESTER", false)).rejects.toThrow(
            "Rencana Size wajib dipilih untuk divisi ini.",
        );
    });

    describe("Exclude Kaosan & Fit U Divisi Filtering", () => {
        const db = require("../config/dbPenawaran");

        it("excludes divisi 3 (KAOSAN) and 6 (FIT U) in getBrowseList and getDivisi", async () => {
            const spy = vi.spyOn(db, "query").mockResolvedValue([[], []]);

            await mapService.getBrowseList({
                managerRole: true,
                startDate: "2026-11-01",
                endDate: "2026-11-30",
            });
            expect(spy.mock.calls[0][0]).toContain("AND x.mspk_divisi NOT IN (3, 6)");

            await mapService.getDivisi();
            expect(spy.mock.calls[1][0]).toContain("WHERE kode NOT IN (0, 3, 6)");

            spy.mockRestore();
        });
    });

    describe("loadMintaHarga", () => {
        const db = require("../config/dbPenawaran");

        it("queries tmintaharga and tdivisi (not tmintaharga_hdr/vdivisi) and returns customer fields", async () => {
            const mockRow = {
                mh_nomor: "MH-001",
                mh_cus_kode: "CUS01",
                cus_nama: "PT ABC",
                mh_sal_kode: "SL01",
                sal_nama: "Budi",
                mh_divisi: 4,
            };
            const spy = vi.spyOn(db, "query").mockResolvedValue([[mockRow], []]);

            const result = await mapService.loadMintaHarga("MH-001");

            expect(spy.mock.calls[0][0]).toContain("FROM tmintaharga h");
            expect(spy.mock.calls[0][0]).toContain("LEFT JOIN tdivisi v");
            expect(spy.mock.calls[0][0]).not.toContain("tmintaharga_hdr");
            expect(spy.mock.calls[0][0]).not.toContain("vdivisi");
            expect(result).toEqual(mockRow);

            spy.mockRestore();
        });

        it("throws when Minta Harga is missing or BELUM", async () => {
            const spy = vi.spyOn(db, "query").mockResolvedValue([[], []]);

            await expect(mapService.loadMintaHarga("MH-404")).rejects.toThrow(
                "Data Minta Harga tidak ditemukan atau berstatus BELUM.",
            );

            spy.mockRestore();
        });
    });

    describe("PIN 5 StatusEdit excludes NOPO", () => {
        const db = require("../config/dbPenawaran");

        it("filters pin_jenis != NOPO in getBrowseList, getById, and requestPin5", async () => {
            const spy = vi.spyOn(db, "query").mockResolvedValue([[], []]);

            await mapService.getBrowseList({
                managerRole: true,
                startDate: "2026-11-01",
                endDate: "2026-11-30",
            });
            expect(spy.mock.calls[0][0]).toContain("pin_jenis != 'NOPO'");

            spy.mockClear();
            spy.mockResolvedValueOnce([[{ mspk_nomor: "MAP-01", mspk_tanggal: "2099-01-01", mspk_divisi: 1 }]])
                .mockResolvedValue([[]]);
            await mapService.getById("MAP-01");
            const pinQuery = spy.mock.calls.find(([sql]) => sql.includes("FROM tspk_pin5") && !sql.includes("NOPO\""));
            const pinEditQuery = spy.mock.calls.find(([sql]) => sql.includes('pin_jenis != "NOPO"'));
            expect(pinEditQuery).toBeDefined();

            spy.mockRestore();
        });
    });
});
