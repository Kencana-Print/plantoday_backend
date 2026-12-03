const lookupService = require("../services/lookupService");
const { isManagerUser, getAuthSalesKode } = require("../utils/trackingHelper");

const buildUserCtx = (req) => ({
    isManager: isManagerUser(req),
    salesKode: getAuthSalesKode(req),
    userNama: String(req.user?.nama || "").trim(),
});

const getPerusahaan = async (_req, res) => {
    try {
        const data = await lookupService.getPerusahaan();
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchCustomer = async (req, res) => {
    try {
        const keyword = req.query.q ?? req.query.search ?? "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 50;
        const data = await lookupService.searchCustomer(keyword, page, limit);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getSales = async (req, res) => {
    try {
        const data = await lookupService.getSales(buildUserCtx(req));
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getDivisi = async (_req, res) => {
    try {
        const data = await lookupService.getDivisi();
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchJenisOrder = async (req, res) => {
    try {
        const data = await lookupService.searchJenisOrder(req.query.divisi || "");
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getCabangPabrik = async (req, res) => {
    try {
        const data = await lookupService.getCabangPabrik(req.query.type || "");
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getWorkshops = async (_req, res) => {
    try {
        const data = await lookupService.getWorkshops();
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getKepentinganSpk = async (_req, res) => {
    try {
        const data = await lookupService.getKepentinganSpk();
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getKetPo = async (_req, res) => {
    try {
        const data = await lookupService.getKetPo();
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchMintaHarga = async (req, res) => {
    try {
        const keyword = req.query.q ?? req.query.search ?? "";
        const custKode = req.query.custKode || req.query.cusKode || "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 50;
        const data = await lookupService.searchMintaHarga(
            keyword,
            custKode,
            page,
            limit,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchPenawaran = async (req, res) => {
    try {
        const keyword = req.query.q ?? req.query.search ?? "";
        const custKode = req.query.custKode || req.query.cusKode || "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 50;
        const data = await lookupService.searchPenawaran(
            keyword,
            custKode,
            page,
            limit,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchPenawaranDetail = async (req, res) => {
    try {
        const nomor = req.query.nomor || req.query.penawaranNomor || "";
        if (!nomor) {
            return res.status(400).json({
                success: false,
                message: "Nomor penawaran wajib diisi.",
            });
        }
        const data = await lookupService.searchPenawaranDetail(
            nomor,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchSpkProduksi = async (req, res) => {
    try {
        const keyword = req.query.q ?? req.query.search ?? "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 50;
        const data = await lookupService.searchSpkProduksi(
            keyword,
            page,
            limit,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchMapGarmen = async (req, res) => {
    try {
        const keyword = req.query.q ?? req.query.search ?? "";
        const cusKode = req.query.cusKode || req.query.custKode || "";
        const perushKode = req.query.perushKode || "";
        const divisi = req.query.divisi || "";
        const includeClosed =
            req.query.includeClosed === "true" || req.query.includeClosed === "1";

        const data = await lookupService.searchMapGarmen(
            keyword,
            cusKode,
            perushKode,
            divisi,
            includeClosed,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const validateMapGarmen = async (req, res) => {
    try {
        const { nomor } = req.params;
        if (!nomor) {
            return res.status(400).json({
                success: false,
                message: "Nomor MAP wajib diisi.",
            });
        }
        const data = await lookupService.validateMapGarmen(
            nomor,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchSpk = async (req, res) => {
    try {
        const keyword = req.query.q ?? req.query.search ?? "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 50;
        const filterMode = req.query.filterMode || "all";
        const cusKode = req.query.cusKode || req.query.custKode || "";
        const perushKode = req.query.perushKode || "";
        const divisi = req.query.divisi || "";

        const data = await lookupService.searchSpk(
            keyword,
            page,
            limit,
            filterMode,
            { cusKode, perushKode, divisi },
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchMppb = async (req, res) => {
    try {
        const keyword = req.query.q ?? req.query.search ?? "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 50;
        const data = await lookupService.searchMppb(
            keyword,
            page,
            limit,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchSjMemo = async (req, res) => {
    try {
        const keyword = req.query.q ?? req.query.search ?? "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 50;
        const data = await lookupService.searchSjMemo(
            keyword,
            page,
            limit,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getSjMemoMapList = async (req, res) => {
    try {
        const nomor = req.query.nomor || req.params.nomor || "";
        if (!nomor) {
            return res.status(400).json({
                success: false,
                message: "Nomor SJ Memo wajib diisi.",
            });
        }
        const data = await lookupService.getSjMemoMapList(
            nomor,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const findSjMemoByMap = async (req, res) => {
    try {
        const nomor = req.query.nomor || req.params.nomor || "";
        if (!nomor) {
            return res.status(400).json({
                success: false,
                message: "Nomor MAP wajib diisi.",
            });
        }
        const data = await lookupService.findSjMemoByMap(
            nomor,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchInvDc = async (req, res) => {
    try {
        const keyword = req.query.q ?? req.query.search ?? "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 50;
        const data = await lookupService.searchInvDc(keyword, page, limit);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchSoKaosan = async (req, res) => {
    try {
        const keyword = req.query.q ?? req.query.search ?? "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 50;
        const joKode = req.query.joKode || "";
        const cabKaos = req.user?.cabangKaos || req.query.cabKaos || "";
        const userKode = req.user?.kode || "";
        const data = await lookupService.searchSoKaosan(
            keyword,
            cabKaos,
            page,
            limit,
            joKode,
            userKode,
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getHistoryAlokasi = async (req, res) => {
    try {
        const cusKode = req.query.cusKode || req.query.custKode || "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 20;
        const data = await lookupService.getHistoryAlokasi(
            cusKode,
            page,
            limit,
            buildUserCtx(req),
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getSetoranPembayaranLookup = async (req, res) => {
    try {
        const cusKode = req.query.cus_kode || req.query.cusKode || "";
        const tipe = req.query.tipe || "ALL";
        const q = req.query.q ?? req.query.search ?? "";
        const page = req.query.page || 1;
        const limit = req.query.limit || 50;
        const data = await lookupService.getSetoranPembayaranLookup(
            cusKode,
            tipe,
            q,
            page,
            limit,
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        const status = error.message.includes("wajib") || error.message.includes("harus") ? 400 : 500;
        return res.status(status).json({ success: false, message: error.message });
    }
};

module.exports = {
    getPerusahaan,
    searchCustomer,
    getSales,
    getDivisi,
    searchJenisOrder,
    getCabangPabrik,
    getWorkshops,
    getKepentinganSpk,
    getKetPo,
    searchMintaHarga,
    searchPenawaran,
    searchPenawaranDetail,
    searchSpkProduksi,
    searchMapGarmen,
    validateMapGarmen,
    searchSpk,
    searchMppb,
    searchSjMemo,
    getSjMemoMapList,
    findSjMemoByMap,
    searchInvDc,
    searchSoKaosan,
    getHistoryAlokasi,
    getSetoranPembayaranLookup,
};
