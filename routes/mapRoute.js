const express = require("express");
const router = express.Router();
const path = require("path");
const fs = require("fs");
const multer = require("multer");

const auth = require("../middleware/auth");
const mapController = require("../controllers/mapController");

// Temporary upload folder for uploaded images/PDFs before processing
const tempDir = path.join(process.cwd(), "uploads", "temp");
if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, tempDir),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || "").toLowerCase();
        cb(null, `map-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
    },
});

const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
    fileFilter: (req, file, cb) => {
        const mime = String(file.mimetype || "").toLowerCase();
        if (mime.startsWith("image/") || mime === "application/pdf") {
            return cb(null, true);
        }
        return cb(new Error("File harus berupa gambar (JPG, PNG) atau dokumen PDF."));
    },
});

// --- LOOKUPS & HELPER ROUTES ---
router.get("/map/lookups/init-grids", auth, mapController.getInitGrids);
router.get("/map/lookups/spk-informasi/:divisi", auth, mapController.getSpkInformasi);
router.get("/map/lookups/minta-harga/:nomor", auth, mapController.loadMintaHarga);
router.get("/map/lookups/katalog/customer/:cusKode", auth, mapController.getKatalogCustomer);
router.get("/map/lookups/search-lhk-desain", auth, mapController.searchLhkDesain);
router.get("/map/lookups/check-duplikat", auth, mapController.checkDuplikatNama);
router.get("/map/lookups/nama-suggestions", auth, mapController.getNamaSuggestions);
router.get("/map/lookups/divisi", auth, mapController.getDivisi);
router.get("/map/lookups/jenis-order", auth, mapController.getJenisOrder);
router.get("/map/lookups/pabrik", auth, mapController.getPabrik);

// --- PRINT ROUTE ---
router.get("/map/print/:nomor", auth, mapController.getPrintData);
router.get("/map-form/print/:nomor", auth, mapController.getPrintData);

// --- UPLOAD ROUTE ---
router.post("/map/upload-gambar", auth, (req, res, next) => {
    upload.single("gambar")(req, res, (err) => {
        if (err) {
            return res.status(400).json({
                success: false,
                message: err.message || "Gagal memproses file upload.",
            });
        }
        return next();
    });
}, mapController.uploadImage);

// --- BROWSE & CRUD ---
router.get("/map", auth, mapController.getBrowseList);
router.post("/map/save", auth, mapController.save);
router.post("/map", auth, mapController.save);

// --- ACTIONS ---
router.put("/map/:nomor/close", auth, mapController.toggleClose);
router.put("/map/:nomor/approve", auth, mapController.approveCmo);
router.put("/map/:nomor/batal-approve", auth, mapController.batalApproveCmo);
router.post("/map/:nomor/pin5", auth, mapController.requestPin5);
router.patch("/map/:nomor/clear-penawaran", auth, mapController.clearPenawaran);

// --- DETAIL & UPDATE ---
router.get("/map/detail/:nomor", auth, mapController.getById);
router.get("/map-form/:nomor", auth, mapController.getById);
router.get("/map/:nomor", auth, mapController.getById);
router.put("/map/:nomor", auth, mapController.save);
router.delete("/map/:nomor", auth, (req, res) => res.status(403).json({ success: false, message: "Akses hapus data MAP dinonaktifkan." }));

// --- ALIAS KOMPATIBEL MANKSI (frontend memanggil /penjualan/map-form/...) ---
// Pertahankan route lama /api/map... supaya PlanToday existing tetap jalan.
router.get("/penjualan/map-form/:nomor", auth, mapController.getById);
router.post("/penjualan/map-form/save", auth, mapController.save);
router.put("/penjualan/map-form/:nomor", auth, mapController.save);
router.patch("/penjualan/map-form/:nomor/clear-penawaran", auth, mapController.clearPenawaran);
router.post("/penjualan/map-form/upload-gambar", auth, (req, res, next) => {
    upload.single("gambar")(req, res, (err) => {
        if (err) {
            return res.status(400).json({
                success: false,
                message: err.message || "Gagal memproses file upload.",
            });
        }
        return next();
    });
}, mapController.uploadImage);
// Lookup helper alias (nama path disamakan MANKSI)
router.get("/penjualan/map-form/init-grids", auth, mapController.getInitGrids);
router.get("/penjualan/map-form/spk-informasi/:divisi", auth, mapController.getSpkInformasi);
router.get("/penjualan/map-form/minta-harga/:nomor", auth, mapController.loadMintaHarga);
router.get("/penjualan/map-form/katalog/customer/:cusKode", auth, mapController.getKatalogCustomer);
router.get("/penjualan/map-form/search-lhk-desain", auth, mapController.searchLhkDesain);
router.get("/penjualan/map-form/check-duplikat", auth, mapController.checkDuplikatNama);
router.get("/penjualan/map-form/nama-suggestions", auth, mapController.getNamaSuggestions);
router.get("/penjualan/map-form/print/:nomor", auth, mapController.getPrintData);

module.exports = router;
