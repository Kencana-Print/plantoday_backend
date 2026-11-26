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
});
