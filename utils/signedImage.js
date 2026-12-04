const crypto = require("crypto");
const path = require("path");
const { smartImageMiddleware } = require("../middleware/smartImageMiddleware");

const DAY_MS = 24 * 60 * 60 * 1000;

const sign = (files, exp) =>
    crypto
        .createHmac("sha256", process.env.JWT_SECRET || "")
        .update(`gambar:${exp}:${files}`)
        .digest("hex");

/**
 * URL gambar untuk MAP/SO. Path file ditaruh di query string karena nginx
 * production mencegat semua URL yang path-nya berakhiran .jpg. Tanda tangan
 * dipakai sebagai pengganti header Authorization, yang tidak bisa dikirim <img>.
 * @param {string[]} files - path relatif terhadap public/images, urut prioritas
 */
const buildImageUrl = (files) => {
    const f = files.join("|");
    // Dibulatkan per hari supaya URL stabil dan cache browser terpakai
    const exp = (Math.floor(Date.now() / DAY_MS) + 2) * DAY_MS;
    return `/api/gambar?f=${encodeURIComponent(f)}&exp=${exp}&sig=${sign(f, exp)}`;
};

const isValidSignature = (f, exp, sig) => {
    if (!process.env.JWT_SECRET || !f || !(Number(exp) > Date.now())) return false;
    const expected = Buffer.from(sign(f, exp));
    const actual = Buffer.from(sig);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
};

const serveSignedImage = async (req, res) => {
    const f = String(req.query.f || "");
    if (!isValidSignature(f, String(req.query.exp || ""), String(req.query.sig || ""))) {
        return res.status(403).json({ success: false, message: "Link gambar tidak valid atau kedaluwarsa" });
    }

    for (const file of f.split("|")) {
        let found = true;
        req.url = `/${file.split("/").map(encodeURIComponent).join("/")}`;
        await smartImageMiddleware(req, res, () => {
            found = false;
        });
        if (found) return;
    }
    return res.status(404).json({ success: false, message: "Gambar tidak ditemukan" });
};

/** Tolak nilai dari client yang bisa keluar dari folder gambar. */
const assertSafeSegment = (value, label) => {
    const s = String(value || "").trim();
    if (!s || s === "." || s === ".." || s !== path.basename(s) || /[\\/|\0]/.test(s)) {
        throw new Error(`${label} tidak valid.`);
    }
    return s;
};

module.exports = { buildImageUrl, serveSignedImage, assertSafeSegment };
