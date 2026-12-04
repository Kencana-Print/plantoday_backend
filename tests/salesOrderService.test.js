import { describe, it, expect, vi, afterEach } from "vitest";
const db = require("../config/dbPenawaran");
const mapService = require("../services/mapService");
const salesOrderService = require("../services/salesOrderService");
const salesOrderController = require("../controllers/salesOrderController");
const salesOrderRoute = require("../routes/salesOrderRoute");
const {
    getTierPlafon,
    hitungNilaiOrder,
    checkPlafonSo,
} = require("../utils/plafonHelper");

afterEach(() => {
    vi.restoreAllMocks();
});

describe("MAP toggleClose Security Guards", () => {
    it("blocks non-owner sales from closing/opening another sales's MAP", async () => {
        vi.spyOn(db, "query").mockResolvedValueOnce([
            [{
                mspk_nomor: "MAP-01",
                mspk_tanggal: "2026-11-10",
                mspk_sal_kode: "SL001",
                user_create: "USER1",
                mspk_jumlah_kirim: 0,
                mspk_close: "N",
            }],
        ]);

        await expect(
            mapService.toggleClose(
                "MAP-01",
                "Y",
                { sales_kode: "SL999", nama: "OTHER", isManager: false },
                "Batal order",
            ),
        ).rejects.toThrow("Anda tidak berhak mengubah status close pada MAP milik sales lain.");
    });

    it("blocks close/open when MAP is inside Tutup Buku period", async () => {
        vi.spyOn(db, "query")
            .mockResolvedValueOnce([
                [{
                    mspk_nomor: "MAP-01",
                    mspk_tanggal: "2020-01-10",
                    mspk_sal_kode: "SL001",
                    user_create: "SL001",
                    mspk_jumlah_kirim: 0,
                    mspk_close: "N",
                }],
            ])
            .mockResolvedValueOnce([[{ tgl_close: 5 }]]);

        await expect(
            mapService.toggleClose(
                "MAP-01",
                "Y",
                { sales_kode: "SL001", isManager: false },
                "Tutup manual",
            ),
        ).rejects.toThrow("Transaksi sudah masuk periode Tutup Buku. Status close tidak bisa diubah.");
    });

    it("blocks manual close/open when MAP is already linked to active SO in tsalesorder", async () => {
        vi.spyOn(db, "query")
            .mockResolvedValueOnce([
                [{
                    mspk_nomor: "MAP-01",
                    mspk_tanggal: "2099-11-10",
                    mspk_sal_kode: "SL001",
                    user_create: "SL001",
                    mspk_jumlah_kirim: 0,
                    mspk_close: "N",
                }],
            ])
            .mockResolvedValueOnce([[{ tgl_close: 5 }]])
            .mockResolvedValueOnce([[{ nomor: "SO-01-KK-000001" }]]);

        await expect(
            mapService.toggleClose(
                "MAP-01",
                "Y",
                { sales_kode: "SL001", isManager: false },
                "Test close",
            ),
        ).rejects.toThrow("MAP ini sudah terhubung dengan SO/SPK Nomor: SO-01-KK-000001. Status close dikunci.");
    });

    it("blocks manual close when MAP already has delivery or Surat Jalan", async () => {
        vi.spyOn(db, "query")
            .mockResolvedValueOnce([
                [{
                    mspk_nomor: "MAP-01",
                    mspk_tanggal: "2099-11-10",
                    mspk_sal_kode: "SL001",
                    user_create: "SL001",
                    mspk_jumlah_kirim: 10,
                    mspk_close: "N",
                }],
            ])
            .mockResolvedValueOnce([[{ tgl_close: 5 }]])
            .mockResolvedValueOnce([[]]);

        await expect(
            mapService.toggleClose(
                "MAP-01",
                "Y",
                { sales_kode: "SL001", isManager: false },
                "Alasan",
            ),
        ).rejects.toThrow("MAP ini sudah memiliki pengiriman barang. Tidak bisa di-Close manual.");
    });

    it("blocks manual close when Surat Jalan exists in tsj_dtl_memo", async () => {
        vi.spyOn(db, "query")
            .mockResolvedValueOnce([
                [{
                    mspk_nomor: "MAP-01",
                    mspk_tanggal: "2099-11-10",
                    mspk_sal_kode: "SL001",
                    user_create: "SL001",
                    mspk_jumlah_kirim: 0,
                    mspk_close: "N",
                }],
            ])
            .mockResolvedValueOnce([[{ tgl_close: 5 }]])
            .mockResolvedValueOnce([[]])
            .mockResolvedValueOnce([[{ sjd_sj_nomor: "SJ-001" }]]);

        await expect(
            mapService.toggleClose(
                "MAP-01",
                "Y",
                { sales_kode: "SL001", isManager: false },
                "Alasan",
            ),
        ).rejects.toThrow("MAP ini sudah memiliki Surat Jalan (SJ-001). Tidak bisa di-Close.");
    });

    it("requires alasan when closing MAP", async () => {
        vi.spyOn(db, "query")
            .mockResolvedValueOnce([
                [{
                    mspk_nomor: "MAP-01",
                    mspk_tanggal: "2099-11-10",
                    mspk_sal_kode: "SL001",
                    user_create: "SL001",
                    mspk_jumlah_kirim: 0,
                    mspk_close: "N",
                }],
            ])
            .mockResolvedValueOnce([[{ tgl_close: 5 }]])
            .mockResolvedValueOnce([[]])
            .mockResolvedValueOnce([[]]);

        await expect(
            mapService.toggleClose(
                "MAP-01",
                "Y",
                { sales_kode: "SL001", isManager: false },
                "   ",
            ),
        ).rejects.toThrow("Alasan Close wajib diisi.");
    });
});

describe("Sales Order (SO) Module", () => {
    it("exports all required functions in service and controller", () => {
        expect(typeof salesOrderService.getBrowseList).toBe("function");
        expect(typeof salesOrderService.getDetail).toBe("function");
        expect(typeof salesOrderService.saveData).toBe("function");
        expect(typeof salesOrderService.deleteOrder).toBe("function");
        expect(typeof salesOrderService.requestPin).toBe("function");
        expect(typeof salesOrderService.getMemoDetail).toBe("function");
        expect(typeof salesOrderService.validateField).toBe("function");
        expect(typeof salesOrderService.getDatelineLimits).toBe("function");
        expect(typeof salesOrderService.checkHakTopUrgent).toBe("function");
        expect(typeof salesOrderService.getInitSizes).toBe("function");
        expect(typeof salesOrderService.getStandarUkuran).toBe("function");
        expect(typeof salesOrderService.getKomponenMaster).toBe("function");
        expect(typeof salesOrderService.getKatalogCustomer).toBe("function");
        expect(typeof salesOrderService.getSizes).toBe("function");
        expect(typeof salesOrderService.getRepeatDetail).toBe("function");
        expect(typeof salesOrderService.processImage).toBe("function");
        expect(typeof salesOrderService.getPrintData).toBe("function");

        expect(typeof salesOrderController.getBrowseList).toBe("function");
        expect(typeof salesOrderController.getDetail).toBe("function");
        expect(typeof salesOrderController.save).toBe("function");
        expect(typeof salesOrderController.deleteOrder).toBe("function");
        expect(typeof salesOrderController.requestPin).toBe("function");
        expect(typeof salesOrderController.getSizes).toBe("function");
        expect(typeof salesOrderController.validateField).toBe("function");
        expect(typeof salesOrderController.getMemoDetail).toBe("function");
        expect(typeof salesOrderController.getRepeatDetail).toBe("function");
        expect(typeof salesOrderController.uploadImage).toBe("function");
        expect(typeof salesOrderController.getDatelineLimits).toBe("function");
        expect(typeof salesOrderController.checkHakTopUrgent).toBe("function");
        expect(typeof salesOrderController.getInitSizes).toBe("function");
        expect(typeof salesOrderController.getStandarUkuran).toBe("function");
        expect(typeof salesOrderController.getKomponenMaster).toBe("function");
        expect(typeof salesOrderController.getKatalogCustomer).toBe("function");
        expect(typeof salesOrderController.getPrintData).toBe("function");
    });

    it("mounts all required SO routes", () => {
        const routes = salesOrderRoute.stack
            .filter((layer) => layer.route)
            .map((layer) => ({
                path: layer.route.path,
                methods: Object.keys(layer.route.methods),
            }));

        expect(routes).toEqual(
            expect.arrayContaining([
                { path: "/so", methods: ["get"] },
                { path: "/so", methods: ["post"] },
                { path: "/so/save", methods: ["post"] },
                { path: "/so/save", methods: ["put"] },
                { path: "/so/detail", methods: ["get"] },
                { path: "/so/detail/:nomor", methods: ["get"] },
                { path: "/so/validate", methods: ["get"] },
                { path: "/so/memo-detail", methods: ["get"] },
                { path: "/so/:nomor/request-pin", methods: ["post"] },
                { path: "/so/:nomor/sizes", methods: ["get"] },
                { path: "/so/:nomor", methods: ["delete"] },
                { path: "/so/print/:nomor", methods: ["get"] },
                { path: "/so/upload-gambar", methods: ["post"] },
            ]),
        );
    });

    it("tidak menyediakan close/open SO untuk aplikasi sales", () => {
        expect(salesOrderService.toggleStatus).toBeUndefined();
        expect(salesOrderController.toggleClose).toBeUndefined();
        const paths = salesOrderRoute.stack
            .filter((layer) => layer.route)
            .map((layer) => layer.route.path);
        expect(paths.filter((path) => path.includes("close"))).toEqual([]);
    });

    it("excludes divisi 3 and 6 in getBrowseList and getKatalogCustomer", async () => {
        const spy = vi.spyOn(db, "query").mockResolvedValue([[{ total: 0 }], []]);

        await salesOrderService.getBrowseList({
            startDate: "2026-11-01",
            endDate: "2026-11-30",
            managerRole: true,
        });
        expect(spy.mock.calls[0][0]).toContain("WHERE y.spk_divisi NOT IN (3, 6)");

        await salesOrderService.getKatalogCustomer("CUS001");
        expect(spy.mock.calls[1][0]).toContain("s.so_divisi NOT IN (3, 6)");
    });

    it("validates required header fields and business rules on saveData", async () => {
        const mockConn = {
            beginTransaction: vi.fn(),
            query: vi.fn().mockResolvedValue([[]]),
            commit: vi.fn(),
            rollback: vi.fn(),
            release: vi.fn(),
        };
        vi.spyOn(db, "getConnection").mockResolvedValue(mockConn);
        vi.spyOn(db, "query").mockResolvedValue([[{ tgl_close: 5 }]]);

        await expect(
            salesOrderService.saveData(
                {
                    header: {
                        spk_tanggal: "2099-11-26",
                        spk_perush_kode: "",
                    },
                    isEdit: false,
                },
                { kode: "SL01" },
            ),
        ).rejects.toThrow("Perusahaan belum diisi.");

        await expect(
            salesOrderService.saveData(
                {
                    header: {
                        spk_tanggal: "2099-11-26",
                        spk_perush_kode: "01",
                        spk_cus_kode: "C01",
                        spk_sal_kode: "S01",
                        spk_jo_kode: "MM",
                        spk_nama: "Spanduk",
                        spk_cab: "P01",
                        spk_divisi: "5",
                        spk_panjang: 0,
                        spk_lebar: 0,
                    },
                    isEdit: false,
                },
                { kode: "SL01" },
            ),
        ).rejects.toThrow("Ukuran Panjang dan Lebar harus diisi untuk divisi MMT/Spanduk.");

        await expect(
            salesOrderService.saveData(
                {
                    header: {
                        spk_tanggal: "2099-11-26",
                        spk_perush_kode: "01",
                        spk_cus_kode: "C01",
                        spk_sal_kode: "S01",
                        spk_jo_kode: "MM",
                        spk_nama: "Spanduk",
                        spk_cab: "P01",
                        spk_divisi: "5",
                        spk_panjang: 100,
                        spk_lebar: 200,
                        spk_harga: 0,
                        spk_ketpo: "",
                    },
                    isEdit: false,
                },
                { kode: "SL01" },
            ),
        ).rejects.toThrow("Jika harga 0, Ket.PO wajib dipilih.");
    });

    it("blocks deleteOrder for non-owner sales or shipped SO", async () => {
        vi.spyOn(db, "query")
            .mockResolvedValueOnce([[{ src: "new" }]])
            .mockResolvedValueOnce([
                [{
                    tanggal: "2099-11-10",
                    mppb: "",
                    jumlah_kirim: 0,
                    sal_kode: "SL001",
                    user_create: "SL001",
                }],
            ]);

        await expect(
            salesOrderService.deleteOrder("SO-01-KK-000001", {
                sales_kode: "SL999",
                isManager: false,
            }),
        ).rejects.toThrow("Anda tidak berhak menghapus SO milik sales lain.");
    });
});

describe("Plafon Check on Create SO", () => {
    it("resolves tier plafon thresholds and order nominal by division", () => {
        expect(getTierPlafon(0)).toBeNull();
        expect(getTierPlafon(5_000_000)?.kategori).toBe("EXTRA SMALL");
        expect(getTierPlafon(5_000_000)?.approver).toBe("MM");
        expect(getTierPlafon(10_000_000)?.kategori).toBe("SMALL");
        expect(getTierPlafon(50_000_000)?.kategori).toBe("MEDIUM");
        expect(getTierPlafon(50_000_000)?.approver).toBe("DIREKTUR");
        expect(getTierPlafon(100_000_000)?.kategori).toBe("LARGE");
        expect(getTierPlafon(250_000_000)?.kategori).toBe("PRIORITAS");

        expect(hitungNilaiOrder({ spk_divisi: "4", spk_jumlah: 100, spk_harga: 50_000 })).toBe(5_000_000);
        expect(hitungNilaiOrder({ spk_divisi: "1", spk_jumlah: 10, spk_panjang: 3, spk_harga: 20_000 })).toBe(600_000);
        expect(hitungNilaiOrder({ spk_divisi: "5", spk_jumlah: 2, spk_panjang: 4, spk_lebar: 3, spk_harga: 25_000 })).toBe(600_000);
    });

    it("rejects passive customer and warns when over plafon in validateField", async () => {
        vi.spyOn(db, "query").mockResolvedValueOnce([
            [{ cus_kode: "C01", cus_aktif: 1, cus_plafon: 20_000_000, cus_plafon_acc: "PENDING_MANAGER" }],
        ]);
        await expect(salesOrderService.validateField("customer", "C01")).rejects.toThrow(
            "Status customer ini pasif (Plafon menunggu ACC MM).",
        );

        vi.spyOn(db, "query")
            .mockResolvedValueOnce([
                [{ cus_kode: "C02", cus_kodei: "", cus_aktif: 0, cus_piutang: "Y", cus_plafon: 10_000_000, cus_plafon_acc: "ACC" }],
            ])
            .mockResolvedValueOnce([[{ sisa_piutang: 8_000_000 }]])
            .mockResolvedValueOnce([[{ jmlTunggakan: 0 }]]);

        const res = await salesOrderService.validateField("customer", "C02", 5_000_000);
        expect(res.valid).toBe(true);
        expect(res.pin).toBe("Y");
        expect(res.warn).toContain("melebihi batas plafon");
    });

    it("blocks Create SO for passive customer", async () => {
        const mockConn = {
            beginTransaction: vi.fn(),
            query: vi.fn().mockResolvedValueOnce([
                [{ cus_kode: "C01", cus_aktif: 1, cus_plafon: 60_000_000, cus_plafon_acc: "PENDING_DIREKSI" }],
            ]),
            commit: vi.fn(),
            rollback: vi.fn(),
            release: vi.fn(),
        };
        vi.spyOn(db, "getConnection").mockResolvedValue(mockConn);
        vi.spyOn(db, "query").mockResolvedValue([[{ tgl_close: 5 }]]);

        await expect(
            salesOrderService.saveData(
                {
                    header: {
                        spk_tanggal: "2099-11-26",
                        spk_perush_kode: "01",
                        spk_cus_kode: "C01",
                        spk_sal_kode: "S01",
                        spk_jo_kode: "KK",
                        spk_nama: "Kaos",
                        spk_cab: "P01",
                        spk_divisi: "4",
                        spk_tipe: "Reguler",
                        spk_jumlah: 10,
                        spk_harga: 50_000,
                    },
                    isEdit: false,
                },
                { kode: "SL01" },
            ),
        ).rejects.toThrow("Status customer ini pasif (Plafon menunggu ACC Direktur).");
    });

    it("saves SO as pasif and requests tcustomer_pin when sisa piutang + order exceeds plafon", async () => {
        const mockConn = {
            beginTransaction: vi.fn(),
            query: vi.fn(async (sql) => {
                if (sql.includes("FROM tcustomer WHERE cus_kode =")) {
                    return [[{ cus_kode: "C02", cus_kodei: "", cus_aktif: 0, cus_piutang: "Y", cus_plafon: 10_000_000, cus_plafon_acc: "ACC" }]];
                }
                if (sql.includes("FROM piutang_debet p") && sql.includes("sisa_piutang")) {
                    return [[{ sisa_piutang: 7_000_000 }]];
                }
                if (sql.includes("COUNT(p.Nota) AS jmlTunggakan")) {
                    return [[{ jmlTunggakan: 0 }]];
                }
                if (sql.includes("MAX(CAST(SUBSTR(so_nomor")) {
                    return [[{ jumlah: 0 }]];
                }
                return [[]];
            }),
            commit: vi.fn(),
            rollback: vi.fn(),
            release: vi.fn(),
        };
        vi.spyOn(db, "getConnection").mockResolvedValue(mockConn);
        vi.spyOn(db, "query").mockResolvedValue([[{ tgl_close: 5 }]]);

        const res = await salesOrderService.saveData(
            {
                header: {
                    spk_tanggal: "2099-11-26",
                    spk_perush_kode: "01",
                    spk_cus_kode: "C02",
                    spk_sal_kode: "S01",
                    spk_jo_kode: "KK",
                    spk_nama: "Kaos",
                    spk_cab: "P01",
                    spk_divisi: "4",
                    spk_tipe: "Reguler",
                    spk_jumlah: 100,
                    spk_harga: 50_000, // 5_000_000 -> total 12_000_000 > 10_000_000
                    spk_nomor_po: "PO-01",
                    spk_acc_customer: "Y",
                    spk_acc_tanggal: "2099-11-26",
                },
                dtlSize: [{ size: "L", qty: 100 }],
                isEdit: false,
            },
            { kode: "SL01" },
        );

        expect(res.nomor).toBe("SO-01-KK-000001");
        expect(res.butuhPin).toBe(true);
        expect(res.plafonExceeded).toBe(true);
        const insertSoCall = mockConn.query.mock.calls.find(([sql]) => sql.includes("INSERT INTO tsalesorder"));
        expect(insertSoCall[1][0].so_aktif).toBe("N");
        const insertPinCall = mockConn.query.mock.calls.find(([sql]) => sql.includes("INSERT INTO tcustomer_pin"));
        expect(insertPinCall).toBeDefined();
    });

    it("saves SO as aktif without tcustomer_pin when within plafon", async () => {
        const mockConn = {
            beginTransaction: vi.fn(),
            query: vi.fn(async (sql) => {
                if (sql.includes("FROM tcustomer WHERE cus_kode =")) {
                    return [[{ cus_kode: "C02", cus_kodei: "", cus_aktif: 0, cus_piutang: "Y", cus_plafon: 10_000_000, cus_plafon_acc: "ACC" }]];
                }
                if (sql.includes("FROM piutang_debet p") && sql.includes("sisa_piutang")) {
                    return [[{ sisa_piutang: 2_000_000 }]];
                }
                if (sql.includes("COUNT(p.Nota) AS jmlTunggakan")) {
                    return [[{ jmlTunggakan: 0 }]];
                }
                if (sql.includes("MAX(CAST(SUBSTR(so_nomor")) {
                    return [[{ jumlah: 1 }]];
                }
                return [[]];
            }),
            commit: vi.fn(),
            rollback: vi.fn(),
            release: vi.fn(),
        };
        vi.spyOn(db, "getConnection").mockResolvedValue(mockConn);
        vi.spyOn(db, "query").mockResolvedValue([[{ tgl_close: 5 }]]);

        const res = await salesOrderService.saveData(
            {
                header: {
                    spk_tanggal: "2099-11-26",
                    spk_perush_kode: "01",
                    spk_cus_kode: "C02",
                    spk_sal_kode: "S01",
                    spk_jo_kode: "KK",
                    spk_nama: "Kaos",
                    spk_cab: "P01",
                    spk_divisi: "4",
                    spk_tipe: "Reguler",
                    spk_jumlah: 100,
                    spk_harga: 50_000, // 5_000_000 -> total 7_000_000 <= 10_000_000
                    spk_nomor_po: "PO-01",
                    spk_acc_customer: "Y",
                    spk_acc_tanggal: "2099-11-26",
                },
                dtlSize: [{ size: "L", qty: 100 }],
                isEdit: false,
            },
            { kode: "SL01" },
        );

        expect(res.nomor).toBe("SO-01-KK-000002");
        expect(res.butuhPin).toBe(false);
        expect(res.plafonExceeded).toBe(false);
        const insertSoCall = mockConn.query.mock.calls.find(([sql]) => sql.includes("INSERT INTO tsalesorder"));
        expect(insertSoCall[1][0].so_aktif).toBe("Y");
        const deletePinCall = mockConn.query.mock.calls.find(([sql]) => sql.includes("DELETE FROM tcustomer_pin"));
        expect(deletePinCall).toBeDefined();
    });
});

describe("SO Detail PIN 5 & Invoice Lock Fields", () => {
    it("exposes StatusEdit, UrutPin, IsInvoiced, HasApprovedInvoice and excludes NOPO", async () => {
        vi.spyOn(db, "query").mockImplementation(async (sql) => {
            if (sql.includes("FROM tsalesorder s")) {
                return [[{ so_nomor: "SO-01", spk_nomor: "SO-01", so_tanggal: "2099-01-01", spk_tanggal: "2099-01-01", spk_memo: "", spk_lhk_nomor: "" }]];
            }
            if (sql.includes("FROM tspk_pin5 p1")) {
                return [[{ pin_urut: 2, pin_acc: "", pin_dipakai: "" }]];
            }
            if (sql.includes("FROM tinv_dtl")) {
                return [[{ 1: 1 }]];
            }
            if (sql.includes('pin_jenis="INVOICE"')) {
                return [[]];
            }
            return [[]];
        });

        const detail = await salesOrderService.getDetail("SO-01");
        expect(detail.header.StatusEdit).toBe("WAIT");
        expect(detail.header.UrutPin).toBe(2);
        expect(detail.header.IsInvoiced).toBe(1);
        expect(detail.header.HasApprovedInvoice).toBe(false);

        const pin5Call = db.query.mock.calls.find(([sql]) => sql.includes("FROM tspk_pin5 p1"));
        expect(pin5Call[0]).toContain('pin_jenis != "NOPO"');
    });
});

describe("SO Dateline Limits", () => {
    it("resolves minHari, maxHari, and isKebal for divisi 3 kaosan and divisi 4 KS", async () => {
        vi.spyOn(db, "query").mockResolvedValue([[{
            spanduk1: 1,
            spanduk2: 7,
            mmt1: 2,
            mmt2: 14,
            kaosan1: 3,
            kaosan2: 10,
            kaosan1sb: 5,
            kaosan2sb: 20,
            garmen1: 7,
            garmen2: 21,
        }]]);

        const brKdc = await salesOrderService.getDatelineLimits("3", "BR", "STANDART", "KDC");
        expect(brKdc).toEqual({ minHari: 5, maxHari: 20, isKebal: false });

        const brCab = await salesOrderService.getDatelineLimits("3", "BR", "STANDART", "KSL");
        expect(brCab).toEqual({ minHari: 5, maxHari: 20, isKebal: true });

        const ks = await salesOrderService.getDatelineLimits("4", "KS", "STANDART", "");
        expect(ks).toEqual({ minHari: 0, maxHari: 30, isKebal: false });

        const garmen = await salesOrderService.getDatelineLimits("4", "KM", "STANDART", "");
        expect(garmen).toEqual({ minHari: 7, maxHari: 21, isKebal: false });
    });
});