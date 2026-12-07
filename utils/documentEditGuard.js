// Kunci edit MAP/SO. Semua nilai dokumen harus berasal dari database,
// bukan dari payload klien.
const norm = (v) => String(v ?? "").trim().toUpperCase();

const isDocumentOwner = ({ salesKode, userCreate }, user) => {
    if (!user) return false;
    if (user.isManager) return true;

    const userSales = norm(user.sales_kode);
    if (userSales && userSales === norm(salesKode)) return true;

    const creator = norm(userCreate);
    // user_create di tsalesorder dipotong 10 karakter saat disimpan.
    return (
        !!creator &&
        [user.sales_kode, user.nama, user.id]
            .map(norm)
            .some((v) => v && (v === creator || v.slice(0, 10) === creator))
    );
};

const assertDocumentEditable = ({
    label,
    salesKode,
    userCreate,
    isClosed,
    statusPin,
    isTutupBuku,
    user,
}) => {
    if (!isDocumentOwner({ salesKode, userCreate }, user)) {
        throw new Error(`${label} ini milik sales lain.`);
    }
    if (statusPin === "WAIT") {
        throw new Error(`Pengajuan perubahan ${label} masih menunggu persetujuan.`);
    }
    if (statusPin === "TOLAK") {
        throw new Error(`Pengajuan perubahan ${label} ditolak.`);
    }
    if (isTutupBuku) {
        throw new Error("Anda tidak boleh input/ubah di tanggal periode yang sudah diclose.");
    }
    if (isClosed && statusPin !== "ACC") {
        throw new Error(`${label} sudah di-close.`);
    }
};

// Lampiran diunggah setelah dokumen disimpan (saat itu persetujuan PIN sudah
// terpakai), jadi yang dicek hanya keberadaan dokumen dan kepemilikannya.
const resolveUploadCabang = (label, row, user) => {
    const fail = (status, message) => {
        throw Object.assign(new Error(message), { status });
    };
    if (!row) fail(404, `${label} tidak ditemukan.`);
    if (!isDocumentOwner(row, user)) fail(403, `${label} ini milik sales lain.`);
    return String(row.cabang || "").trim() || "HO-";
};

module.exports = { assertDocumentEditable, isDocumentOwner, resolveUploadCabang };
