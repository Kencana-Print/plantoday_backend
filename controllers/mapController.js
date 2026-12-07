const fs = require("fs");
const mapService = require("../services/mapService");
const {
    normalizeDate,
    getCurrentMonthRange,
    isManagerUser,
    getAuthSalesKode,
} = require("../utils/trackingHelper");

const getBrowseList = async (req, res) => {
    try {
        const currentRange = getCurrentMonthRange();
        const startDate = normalizeDate(req.query.startDate) || currentRange.start;
        const endDate = normalizeDate(req.query.endDate) || currentRange.end;
        const managerRole = isManagerUser(req);
        const authSalesKode = getAuthSalesKode(req);

        const data = await mapService.getBrowseList({
            managerRole,
            authSalesKode,
            startDate,
            endDate,
            search: req.query.search || "",
            cabang: req.query.cabang || "",
            divisi: req.query.divisi || "",
            canLihatCus: true,
            canLihatHarga: true,
        });

        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getById = async (req, res) => {
    try {
        const { nomor } = req.params;
        const data = await mapService.getById(nomor);
        if (!data) {
            return res.status(404).json({ success: false, message: "Data MAP tidak ditemukan." });
        }
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const save = async (req, res) => {
    try {
        const body = { ...req.body };
        if (req.params?.nomor && !body.Nomor) {
            body.Nomor = req.params.nomor;
        }
        const isNewMode = !body.Nomor || body.Nomor === "Baru= Nomor Otomatis";
        const userKode = (req.user?.nama || req.user?.sales_kode || "MOBILE").toUpperCase();
        const savedNomor = await mapService.save(body, userKode, isNewMode, {
            id: req.user?.id,
            nama: req.user?.nama,
            sales_kode: req.user?.sales_kode,
            isManager: isManagerUser(req),
        });

        return res.status(200).json({
            success: true,
            message: "Berhasil menyimpan MAP.",
            nomor: savedNomor,
        });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const deleteMap = async (req, res) => {
    try {
        const { nomor } = req.params;
        await mapService.deleteMap(nomor, req.user);
        return res.status(200).json({ success: true, message: "MAP berhasil dihapus." });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const toggleClose = async (req, res) => {
    try {
        const { nomor } = req.params;
        const { isClose, alasan } = req.body;
        if (!isClose || !["Y", "N"].includes(isClose)) {
            return res.status(400).json({ success: false, message: "Nilai isClose harus 'Y' atau 'N'." });
        }
        const user = {
            ...req.user,
            isManager: isManagerUser(req),
        };
        await mapService.toggleClose(nomor, isClose, user, alasan);
        return res.status(200).json({
            success: true,
            message: `MAP berhasil di-${isClose === "Y" ? "Close" : "Open"}.`,
        });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const approveCmo = async (req, res) => {
    try {
        const managerRole = isManagerUser(req);
        if (!managerRole) {
            return res.status(403).json({ success: false, message: "Akses ditolak. Anda tidak memiliki hak CMO." });
        }
        const userKode = (req.user?.nama || req.user?.sales_kode || "MANAGER").toUpperCase();
        await mapService.approveCmo(req.params.nomor, userKode);
        return res.status(200).json({ success: true, message: "Berhasil di-approve." });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const batalApproveCmo = async (req, res) => {
    try {
        const managerRole = isManagerUser(req);
        if (!managerRole) {
            return res.status(403).json({ success: false, message: "Akses ditolak. Anda tidak memiliki hak CMO." });
        }
        await mapService.batalApproveCmo(req.params.nomor);
        return res.status(200).json({ success: true, message: "Approval CMO berhasil dibatalkan." });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const requestPin5 = async (req, res) => {
    try {
        const { nomor } = req.params;
        const { alasan } = req.body;
        if (!alasan || !String(alasan).trim()) {
            return res.status(400).json({ success: false, message: "Alasan pengajuan PIN harus diisi." });
        }
        const userKode = (req.user?.nama || req.user?.sales_kode || "MOBILE").toUpperCase();
        await mapService.requestPin5(nomor, String(alasan).trim(), userKode);
        return res.status(200).json({ success: true, message: "Berhasil diajukan. Menunggu ACC." });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const clearPenawaran = async (req, res) => {
    try {
        const { nomor } = req.params;
        const userKode = (req.user?.nama || req.user?.sales_kode || "MOBILE").toUpperCase();
        await mapService.clearPenawaran(nomor, userKode);
        return res.status(200).json({ success: true, message: "Relasi penawaran berhasil diputuskan." });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const getInitGrids = async (req, res) => {
    try {
        const data = await mapService.getInitGrids();
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getSpkInformasi = async (req, res) => {
    try {
        const data = await mapService.getSpkInformasi(req.params.divisi);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const loadMintaHarga = async (req, res) => {
    try {
        const data = await mapService.loadMintaHarga(req.params.nomor);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

const getKatalogCustomer = async (req, res) => {
    try {
        const { cusKode } = req.params;
        const { q, page, limit } = req.query;
        const data = await mapService.getKatalogCustomer(cusKode, q || "", page || 1, limit || 20);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const searchLhkDesain = async (req, res) => {
    try {
        const { q } = req.query;
        const data = await mapService.searchLhkDesain(q || "");
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const checkDuplikatNama = async (req, res) => {
    try {
        const { nama, divisi, cusKode, excludeNomor } = req.query;
        if (!nama || !divisi || !cusKode) {
            return res.status(200).json({ success: true, data: [] });
        }
        const data = await mapService.checkDuplikatNama(
            nama,
            divisi,
            cusKode,
            excludeNomor || "",
        );
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getDivisi = async (req, res) => {
    try {
        const data = await mapService.getDivisi();
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getJenisOrder = async (req, res) => {
    try {
        const { divisi } = req.query;
        const data = await mapService.getJenisOrder(divisi || "");
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getPabrik = async (req, res) => {
    try {
        const data = await mapService.getPabrik();
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const uploadImage = async (req, res) => {
    try {
        if (!req.file) throw new Error("File tidak ditemukan.");
        const { mapNomor, type } = req.body;

        if (!mapNomor || !type) {
            throw new Error("Nomor MAP dan Tipe file (MAIN/PO/ACC) harus disertakan.");
        }

        if (!["MAIN", "PO", "ACC"].includes(type)) {
            throw new Error("Tipe file harus MAIN, PO, atau ACC.");
        }

        if (type !== "PO" && req.file.mimetype === "application/pdf") {
            throw new Error("Tipe file ini hanya menerima format gambar.");
        }

        const cabang = await mapService.getUploadCabang(mapNomor, {
            ...req.user,
            isManager: isManagerUser(req),
        });

        const filename = await mapService.processImage(
            req.file.path,
            cabang,
            type,
            mapNomor,
            req.file.mimetype,
        );

        return res.status(200).json({
            success: true,
            message: "File berhasil diupload.",
            filename,
        });
    } catch (error) {
        if (req.file) fs.rmSync(req.file.path, { force: true });
        return res.status(error.status || 400).json({ success: false, message: error.message });
    }
};

const getPrintData = async (req, res) => {
    try {
        const { nomor } = req.params;
        const data = await mapService.getPrintData(nomor);
        if (!data) {
            return res.status(404).json({ success: false, message: "Data cetak MAP tidak ditemukan." });
        }
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const getNamaSuggestions = async (req, res) => {
    try {
        const { keyword, divisi, cusKode } = req.query;
        if (!keyword || !divisi || !cusKode) {
            return res.status(200).json({ success: true, data: [] });
        }
        const data = await mapService.getNamaSuggestions(keyword, divisi, cusKode);
        return res.status(200).json({ success: true, data });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    getBrowseList,
    getById,
    save,
    deleteMap,
    toggleClose,
    approveCmo,
    batalApproveCmo,
    requestPin5,
    clearPenawaran,
    getInitGrids,
    getSpkInformasi,
    loadMintaHarga,
    getKatalogCustomer,
    searchLhkDesain,
    checkDuplikatNama,
    getDivisi,
    getJenisOrder,
    getPabrik,
    getPrintData,
    getNamaSuggestions,
    uploadImage,
};
