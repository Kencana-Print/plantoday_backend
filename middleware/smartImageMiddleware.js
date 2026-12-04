const fs = require("fs");
const path = require("path");

const getPublicImageDir = () => {
    const envDir = String(process.env.IMAGE_PUBLIC_DIR || "").trim();
    if (envDir) return path.resolve(envDir);
    return path.join(process.cwd(), "public", "images");
};

const getMountImageDir = () => {
    let envDir = String(process.env.IMAGE_MOUNT_DIR || "").trim();
    if (process.platform === "win32" && envDir.startsWith("/mnt/")) {
        envDir = path.join(process.cwd(), "image");
    }
    if (envDir) return envDir;
    return process.platform === "win32"
        ? path.join(process.cwd(), "image")
        : "/mnt/image";
};

const getMintaHargaDir = () => {
    let envDir = String(process.env.IMAGE_UPLOAD_DIR || "").trim();
    if (process.platform === "win32" && envDir.startsWith("/mnt/")) {
        envDir = path.join(process.cwd(), "image", "mintaharga");
    }
    if (envDir) return envDir;
    return process.platform === "win32"
        ? path.join(process.cwd(), "image", "mintaharga")
        : "/mnt/image/mintaharga";
};

// Check file existence safely with timeout (prevents Windows offline UNC share hang)
const checkFileExists = async (filePath, timeoutMs = 800) => {
    const checkPromise = fs.promises
        .stat(filePath)
        .then((stat) => stat.isFile())
        .catch(() => false);

    if (process.platform === "win32" && filePath.startsWith("\\\\")) {
        const timeoutPromise = new Promise((resolve) =>
            setTimeout(() => resolve(false), timeoutMs),
        );
        return Promise.race([checkPromise, timeoutPromise]);
    }
    return checkPromise;
};

const sendResolvedFile = (res, filePath) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "private, no-cache");
    return res.sendFile(path.resolve(filePath));
};

const isSafeSubPath = (baseDir, targetPath) => {
    const rel = path.relative(path.resolve(baseDir), path.resolve(targetPath));
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
};

const smartImageMiddleware = async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();

    try {
        const cleanPath = decodeURIComponent(req.path || "").replace(/^\/+/, "");
        if (!cleanPath || cleanPath.includes("..")) return next();

        const publicDir = getPublicImageDir();
        const mountDir = getMountImageDir();
        const mhDir = getMintaHargaDir();

        // 1. Cek langsung di public/images/<cleanPath> (e.g. P05/map/MAP-MD-MT-001422.jpg)
        // lalu di folder lokal PlanToday (upload lama sebelum memakai folder Manksi)
        const localPublicDir = path.join(process.cwd(), "public", "images");
        for (const root of new Set([path.resolve(publicDir), localPublicDir])) {
            const directPath = path.join(root, cleanPath);
            if (isSafeSubPath(root, directPath) && (await checkFileExists(directPath))) {
                return sendResolvedFile(res, directPath);
            }
        }

        // 2. Cek apakah path mengikuti pola <cab>/map/<filename>
        const parts = cleanPath.split("/").filter(Boolean);
        const filename = parts[parts.length - 1];
        const isMapSubpath = parts.length >= 3 && parts[1].toLowerCase() === "map";

        const fileVariants = [filename];
        if (filename.toLowerCase().endsWith("-po.jpg")) {
            const base = filename.slice(0, -7);
            fileVariants.push(`${base}-po.pdf`, `${base}-email.jpg`);
        }

        if (isMapSubpath) {
            const requestedCab = parts[0];

            // 2a. Cek varian file (pdf/email) di folder cabang yang diminta
            for (const variant of fileVariants) {
                const variantPath = path.join(publicDir, requestedCab, "map", variant);
                if (isSafeSubPath(publicDir, variantPath) && (await checkFileExists(variantPath))) {
                    return sendResolvedFile(res, variantPath);
                }
            }

            // 2b. Cek di cabang lain di public/images (atau sibling manksi_backend/public/images di lokal)
            const candidateRoots = [publicDir];
            const siblingManksiPublic = path.resolve(process.cwd(), "..", "manksi_backend", "public", "images");
            if (fs.existsSync(siblingManksiPublic) && siblingManksiPublic !== path.resolve(publicDir)) {
                candidateRoots.push(siblingManksiPublic);
            }

            for (const root of candidateRoots) {
                let branches = [];
                try {
                    const entries = await fs.promises.readdir(root, { withFileTypes: true });
                    branches = entries.filter((e) => e.isDirectory()).map((e) => e.name);
                } catch (_) {
                    branches = ["HO-", "P01", "P02", "P03", "P04", "P05"];
                }

                for (const cab of branches) {
                    for (const variant of fileVariants) {
                        const altPath = path.join(root, cab, "map", variant);
                        if (isSafeSubPath(root, altPath) && (await checkFileExists(altPath))) {
                            return sendResolvedFile(res, altPath);
                        }
                    }
                }
            }
        }

        // 3. Fallback ke legacy Delphi flat storage (/mnt/image atau IMAGE_MOUNT_DIR)
        for (const variant of fileVariants) {
            const mountFile = path.join(mountDir, variant);
            if (await checkFileExists(mountFile)) {
                return sendResolvedFile(res, mountFile);
            }
        }

        // 4. Fallback ke folder mintaharga jika file ada di sana
        const mhFile = path.join(mhDir, filename);
        if (await checkFileExists(mhFile)) {
            return sendResolvedFile(res, mhFile);
        }

        // 5. Fallback cerdas untuk MAP via referensi MintaHarga / Referensi Revisi di database
        // (hanya gambar desain; jangan tampilkan desain sebagai bukti PO/ACC)
        if (isMapSubpath && !/-(po|acc)\.\w+$/i.test(filename)) {
            try {
                const db = require("../config/dbPenawaran");
                const mapNomor = filename.replace(/\.(jpg|jpeg|png|pdf)$/i, "").replace(/-po$|-acc$/i, "");
                const [mapRows] = await db.query(
                    "SELECT mspk_mh_nomor, mspk_referensi FROM tmemospk WHERE mspk_nomor = ? LIMIT 1",
                    [mapNomor],
                );
                if (mapRows && mapRows.length > 0) {
                    const { mspk_mh_nomor, mspk_referensi } = mapRows[0];
                    if (mspk_mh_nomor) {
                        const mhFile1 = path.join(mhDir, `${mspk_mh_nomor}.jpg`);
                        if (await checkFileExists(mhFile1)) return sendResolvedFile(res, mhFile1);
                        const mhFile2 = path.join(publicDir, "HO-", "mintaharga", `${mspk_mh_nomor}.jpg`);
                        if (await checkFileExists(mhFile2)) return sendResolvedFile(res, mhFile2);
                        const mhFile3 = path.join(mountDir, "mintaharga", `${mspk_mh_nomor}.jpg`);
                        if (await checkFileExists(mhFile3)) return sendResolvedFile(res, mhFile3);
                    }
                    if (mspk_referensi) {
                        const refFile = path.join(publicDir, parts[0], "map", `${mspk_referensi}.jpg`);
                        if (await checkFileExists(refFile)) return sendResolvedFile(res, refFile);
                        const refMount = path.join(mountDir, `${mspk_referensi}.jpg`);
                        if (await checkFileExists(refMount)) return sendResolvedFile(res, refMount);
                    }
                }
            } catch (_) {}
        }

        // 6. Fallback ke remote media server jika dikonfigurasi (misal di lokal dev: REMOTE_IMAGE_BASE_URL)
        const remoteBase = String(process.env.REMOTE_IMAGE_BASE_URL || process.env.IMAGE_REMOTE_URL || "").trim();
        if (remoteBase && !res.headersSent) {
            const redirectUrl = `${remoteBase.replace(/\/+$/, "")}/${cleanPath}`;
            return res.redirect(302, redirectUrl);
        }

        return next();
    } catch (_) {
        return next();
    }
};

module.exports = {
    smartImageMiddleware,
    getPublicImageDir,
    getMountImageDir,
    getMintaHargaDir,
};
