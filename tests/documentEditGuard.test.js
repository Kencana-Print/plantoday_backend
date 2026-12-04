import { describe, it, expect } from "vitest";
const { assertDocumentEditable } = require("../utils/documentEditGuard");

const doc = (extra = {}) => ({
    label: "SO",
    salesKode: "SL1",
    userCreate: "",
    isClosed: false,
    statusPin: "",
    isTutupBuku: false,
    user: { sales_kode: "SL1", nama: "Budi", isManager: false },
    ...extra,
});

describe("documentEditGuard", () => {
    it("hanya pemilik, pembuat, atau manager", () => {
        const lain = { sales_kode: "SL2", nama: "Christopher Wijaya" };
        expect(() => assertDocumentEditable(doc())).not.toThrow();
        expect(() => assertDocumentEditable(doc({ user: lain }))).toThrow("milik sales lain");
        expect(() => assertDocumentEditable(doc({ user: undefined }))).toThrow("milik sales lain");
        expect(() =>
            assertDocumentEditable(doc({ user: lain, userCreate: "CHRISTOPHE" })),
        ).not.toThrow();
        expect(() =>
            assertDocumentEditable(doc({ user: { isManager: true } })),
        ).not.toThrow();
    });

    it("mengunci WAIT, TOLAK, tutup buku, dan close tanpa ACC", () => {
        for (const extra of [
            { statusPin: "WAIT" },
            { statusPin: "TOLAK" },
            { isTutupBuku: true },
            { isTutupBuku: true, statusPin: "ACC" },
            { isClosed: true },
        ]) {
            expect(() => assertDocumentEditable(doc(extra))).toThrow();
        }
        expect(() =>
            assertDocumentEditable(doc({ isClosed: true, statusPin: "ACC" })),
        ).not.toThrow();
    });
});
