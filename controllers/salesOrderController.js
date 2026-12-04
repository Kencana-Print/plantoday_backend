const salesOrderService = require("../services/salesOrderService");
const {
    normalizeDate,
    getCurrentMonthRange,
    isManagerUser,
    getAuthSalesKode,
} = require("../utils/trackingHelper");

const buildUser = (req) => ({
    id: req.user?.id,
    kode: req.user?.sales_kode || req.user?.id || req.user?.nama || "MOBILE",
    sales_kode: req.user?.sales_kode || "",
    nama: req.user?.nama || "",
    cabang: req.user?.cabang || "",
    isManager: isManagerUser(req),
});

const getBrowseList = async (req, res) => {
    try {
        const currentRange = getCurrentMonthRange();
        const startDate = normalizeDate(req.query.startDate) || currentRange.start;
        const endDate = normalizeDate(req.query.endDate) || currentRange.end;
        const managerRole = isManagerUser(req);
        const authSalesKode = getAuthSalesKode(req);
        const user = buildUser(req);

        const data = await salesOrderService.getBrowseList({
            startDate,
            endDate,
            workshop: req.query.workshop || req.query.cabang || "",
            divisi: req.query.divisi || "",
            customer: req.query.customer || "",
            search: req.query.search || "",
            managerRole,
            authSalesKode,
            userKode: user.kode,
            canLihatCus: true,
            canLihatHarga: true,
        });

        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getDetail = async (req, res) => {
    try {
        const nomor = req.params.nomor || req.query.nomor;
        if (!nomor) {
            return res.status(400).json({ success: false, message: "Nomor SO wajib diisi." });
        }
        const data = await salesOrderService.getDetail(nomor);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(404).json({ success: false, message: error.message });
    }
};

const save = async (req, res) => {
    try {
        if (!req.body.header) {
            return res.status(400).json({ success: false, message: "Data header tidak lengkap." });
        }
        const user = buildUser(req);
        const payload = {
            ...req.body,
            isEdit: req.body.isEdit ?? (req.method === "PUT" || !!req.params.nomor),
        };
        if (req.params.nomor && !payload.header.spk_nomor) {
            payload.header.spk_nomor = req.params.nomor;
        }

        const result = await salesOrderService.saveData(payload, user);
        return res.status(200).json({
            success: true,
            data: result,
            message: result?.butuhPin
                ? payload.isEdit
                    ? "SO berhasil diubah, menunggu ACC plafon/piutang."
                    : "SO berhasil dibuat, status pasif menunggu ACC plafon/piutang."
                : payload.isEdit
                    ? "SO berhasil diubah."
                    : "SO berhasil dibuat.",
        });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const deleteOrder = async (req, res) => {
    try {
        const { nomor } = req.params;
        const user = buildUser(req);
        await salesOrderService.deleteOrder(nomor, user);
        return res.status(200).json({ success: true, message: "Sales Order berhasil dihapus." });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const toggleClose = async (req, res) => {
    try {
        const { nomor } = req.params;
        const { alasan, isClose } = req.body;
        const user = buildUser(req);
        const closeBool = isClose === "Y" || isClose === 1 || isClose === true;
        await salesOrderService.toggleStatus(nomor, alasan || "", closeBool, user);
        return res.status(200).json({
            success: true,
            message: `Status berhasil diubah ke ${closeBool ? "Closed" : "Open"}.`,
        });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const requestPin = async (req, res) => {
    try {
        const { nomor } = req.params;
        const { alasan } = req.body;
        const user = buildUser(req);
        const data = await salesOrderService.requestPin(nomor, alasan, user.kode);
        return res.status(200).json({ success: true, message: "Pengajuan PIN berhasil dikirim.", data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getSizes = async (req, res) => {
    try {
        const nomor = req.params.nomor || req.query.nomor;
        if (!nomor) {
            return res.status(400).json({ success: false, message: "Nomor SO wajib disertakan." });
        }
        const data = await salesOrderService.getSizes(nomor);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const validateField = async (req, res) => {
    try {
        const { type, value, extra } = req.query;
        const result = await salesOrderService.validateField(type, value, extra);
        return res.status(200).json(result);
    } catch (error) {
        return res.status(400).json({ valid: false, message: error.message });
    }
};

const getMemoDetail = async (req, res) => {
    try {
        const nomor = req.params.nomor || req.query.nomor;
        if (!nomor) {
            return res.status(400).json({ success: false, message: "Nomor MAP wajib diisi." });
        }
        const data = await salesOrderService.getMemoDetail(nomor);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const getRepeatDetail = async (req, res) => {
    try {
        const nomor = req.params.nomor || req.query.nomor;
        if (!nomor) {
            return res.status(400).json({ success: false, message: "Nomor SO wajib diisi." });
        }
        const data = await salesOrderService.getRepeatDetail(nomor);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const uploadImage = async (req, res) => {
    try {
        if (!req.file) throw new Error("File gambar tidak ditemukan.");
        const { spkNomor, cabang, type } = req.body;
        if (!spkNomor) throw new Error("Nomor SO harus disertakan.");

        const filename = await salesOrderService.processImage(
            req.file.path,
            cabang || req.user?.cabang || "HO-",
            spkNomor,
            type || "MAIN",
        );
        return res.status(200).json({ success: true, message: "Gambar berhasil diupload.", filename });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const getDatelineLimits = async (req, res) => {
    try {
        const { divisi, joKode, kepentingan } = req.query;
        const cabKaos = req.user?.cabangKaos || "";
        const userKode = req.user?.kode || "";
        if (!divisi || !kepentingan) {
            return res.status(400).json({
                success: false,
                message: "Parameter divisi dan kepentingan harus dikirim.",
            });
        }
        const data = await salesOrderService.getDatelineLimits(
            divisi,
            joKode,
            kepentingan,
            cabKaos,
            userKode,
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const checkHakTopUrgent = async (req, res) => {
    try {
        const { cusKode, divisi } = req.query;
        if (!cusKode) {
            return res.status(400).json({ success: false, message: "cusKode diperlukan." });
        }
        const berhak = await salesOrderService.checkHakTopUrgent(cusKode, divisi);
        return res.status(200).json({ success: true, berhak });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getInitSizes = async (req, res) => {
    try {
        const data = await salesOrderService.getInitSizes();
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getStandarUkuran = async (req, res) => {
    try {
        const { joKode, varian } = req.query;
        const data = await salesOrderService.getStandarUkuran(joKode, varian || "STANDAR");
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getKomponenMaster = async (req, res) => {
    try {
        const data = await salesOrderService.getKomponenMaster();
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getKatalogCustomer = async (req, res) => {
    try {
        const { cusKode } = req.params;
        const { divisi = "", q = "", page = 1, limit = 20 } = req.query;
        if (!cusKode || !cusKode.trim()) {
            return res.status(200).json({ success: true, data: [], total: 0 });
        }
        const result = await salesOrderService.getKatalogCustomer(
            cusKode,
            divisi,
            q.trim(),
            parseInt(page),
            parseInt(limit),
        );
        return res.status(200).json({ success: true, data: result.items, total: result.total });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getSpkInformasi = async (req, res) => {
    try {
        const divisi = String(req.params.divisi || "1").charAt(0);
        const data = await salesOrderService.getSpkInformasi(divisi);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getPrintData = async (req, res) => {
    try {
        const { nomor } = req.params;
        const data = await salesOrderService.getPrintData(nomor);
        if (!data) {
            return res.status(404).json({ success: false, message: "Data SO tidak ditemukan." });
        }
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    getBrowseList,
    getDetail,
    save,
    deleteOrder,
    toggleClose,
    requestPin,
    getSizes,
    validateField,
    getMemoDetail,
    getRepeatDetail,
    uploadImage,
    getDatelineLimits,
    checkHakTopUrgent,
    getInitSizes,
    getStandarUkuran,
    getKomponenMaster,
    getSpkInformasi,
    getKatalogCustomer,
    getPrintData,
};