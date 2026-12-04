const express = require("express");
const router = express.Router();
const path = require("path");
const fs = require("fs");
const multer = require("multer");

const auth = require("../middleware/auth");
const salesOrderController = require("../controllers/salesOrderController");

const tempDir = path.join(process.cwd(), "uploads", "temp");
if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, tempDir),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || "").toLowerCase();
        cb(null, `so-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
    },
});

const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const mime = String(file.mimetype || "").toLowerCase();
        if (mime.startsWith("image/")) {
            return cb(null, true);
        }
        return cb(new Error("File harus berupa gambar (JPG, PNG)."));
    },
});

// --- LOOKUPS & HELPER ROUTES ---
router.get("/so/lookups/dateline-limits", auth, salesOrderController.getDatelineLimits);
router.get("/so/lookups/top-urgent", auth, salesOrderController.checkHakTopUrgent);
router.get("/so/lookups/init-sizes", auth, salesOrderController.getInitSizes);
router.get("/so/lookups/standar-ukuran", auth, salesOrderController.getStandarUkuran);
router.get("/so/lookups/komponen-master", auth, salesOrderController.getKomponenMaster);
router.get("/so/lookups/spk-informasi/:divisi", auth, salesOrderController.getSpkInformasi);
router.get("/so/lookups/katalog/customer/:cusKode", auth, salesOrderController.getKatalogCustomer);

router.get("/so/validate", auth, salesOrderController.validateField);
router.get("/so/memo-detail", auth, salesOrderController.getMemoDetail);
router.get("/so/memo-detail/:nomor", auth, salesOrderController.getMemoDetail);
router.get("/so/repeat-detail", auth, salesOrderController.getRepeatDetail);
router.get("/so/repeat-detail/:nomor", auth, salesOrderController.getRepeatDetail);

// --- PRINT & UPLOAD ---
router.get("/so/print/:nomor", auth, salesOrderController.getPrintData);
router.post("/so/upload-gambar", auth, (req, res, next) => {
    upload.single("gambar")(req, res, (err) => {
        if (err) {
            return res.status(400).json({
                success: false,
                message: err.message || "Gagal memproses file gambar.",
            });
        }
        return next();
    });
}, salesOrderController.uploadImage);

// --- BROWSE & SAVE ---
router.get("/so", auth, salesOrderController.getBrowseList);
router.post("/so/save", auth, salesOrderController.save);
router.put("/so/save", auth, salesOrderController.save);
router.post("/so", auth, salesOrderController.save);

// --- DETAIL & ACTIONS ---
router.get("/so/detail", auth, salesOrderController.getDetail);
router.get("/so/detail/:nomor", auth, salesOrderController.getDetail);
router.get("/so/:nomor/sizes", auth, salesOrderController.getSizes);
router.put("/so/:nomor/close", auth, salesOrderController.toggleClose);
router.put("/so/:nomor/toggle-close", auth, salesOrderController.toggleClose);
router.post("/so/:nomor/request-pin", auth, salesOrderController.requestPin);
router.post("/so/:nomor/pin5", auth, salesOrderController.requestPin);

// --- CRUD BY NOMOR ---
router.get("/so/:nomor", auth, salesOrderController.getDetail);
router.put("/so/:nomor", auth, salesOrderController.save);
router.delete("/so/:nomor", auth, (req, res) => res.status(403).json({ success: false, message: "Akses hapus data SO dinonaktifkan." }));

// --- ALIAS KOMPATIBEL MANKSI (frontend memanggil /penjualan/sales-order/form/...) ---
router.get("/penjualan/sales-order/form/detail", auth, salesOrderController.getDetail);
router.post("/penjualan/sales-order/form/save", auth, salesOrderController.save);
router.post("/penjualan/sales-order/form/upload-gambar", auth, (req, res, next) => {
    upload.single("gambar")(req, res, (err) => {
        if (err) {
            return res.status(400).json({
                success: false,
                message: err.message || "Gagal memproses file gambar.",
            });
        }
        return next();
    });
}, salesOrderController.uploadImage);
router.get("/penjualan/sales-order/form/init-sizes", auth, salesOrderController.getInitSizes);
router.get("/penjualan/sales-order/form/standar-ukuran", auth, salesOrderController.getStandarUkuran);
router.get("/penjualan/sales-order/form/komponen-master", auth, salesOrderController.getKomponenMaster);
router.get("/penjualan/sales-order/form/spk-informasi/:divisi", auth, salesOrderController.getSpkInformasi);
router.get("/penjualan/sales-order/form/katalog/customer/:cusKode", auth, salesOrderController.getKatalogCustomer);
router.get("/penjualan/sales-order/form/memo-detail", auth, salesOrderController.getMemoDetail);
router.get("/penjualan/sales-order/form/memo-detail/:nomor", auth, salesOrderController.getMemoDetail);
router.get("/penjualan/sales-order/form/repeat-detail", auth, salesOrderController.getRepeatDetail);
router.get("/penjualan/sales-order/form/repeat-detail/:nomor", auth, salesOrderController.getRepeatDetail);
router.get("/penjualan/sales-order/form/validate", auth, salesOrderController.validateField);

module.exports = router;