import { describe, it, expect, vi } from "vitest";
const fs = require("fs");
const path = require("path");
const {
    smartImageMiddleware,
    getPublicImageDir,
    getMountImageDir,
    getMintaHargaDir,
} = require("../middleware/smartImageMiddleware");

describe("Smart Image Middleware", () => {
    it("should export helper functions and middleware", () => {
        expect(typeof smartImageMiddleware).toBe("function");
        expect(typeof getPublicImageDir).toBe("function");
        expect(typeof getMountImageDir).toBe("function");
        expect(typeof getMintaHargaDir).toBe("function");
    });

    it("should resolve public image directory", () => {
        const dir = getPublicImageDir();
        expect(dir).toBeTruthy();
        expect(typeof dir).toBe("string");
    });

    it("should pass through non-GET requests to next()", async () => {
        const req = { method: "POST", path: "/images/P05/map/MAP-01.jpg" };
        const res = {};
        const next = vi.fn();

        await smartImageMiddleware(req, res, next);
        expect(next).toHaveBeenCalled();
    });

    it("should pass through requests with no file found to next()", async () => {
        const req = {
            method: "GET",
            path: "/images/NON_EXISTENT_BRANCH/map/NON_EXISTENT_FILE_99999.jpg",
        };
        const res = {
            setHeader: vi.fn(),
            sendFile: vi.fn(),
        };
        const next = vi.fn();

        await smartImageMiddleware(req, res, next);
        expect(next).toHaveBeenCalled();
        expect(res.sendFile).not.toHaveBeenCalled();
    });

    it("should serve a physical file when present in public/images", async () => {
        const testCab = "P99";
        const testFile = "MAP-TEST-SAMPLE-0001.jpg";
        const testDir = path.join(getPublicImageDir(), testCab, "map");
        if (!fs.existsSync(testDir)) {
            fs.mkdirSync(testDir, { recursive: true });
        }
        const fullFilePath = path.join(testDir, testFile);
        fs.writeFileSync(fullFilePath, "dummy-image-content");

        try {
            const req = {
                method: "GET",
                path: `/${testCab}/map/${testFile}`,
            };
            const res = {
                setHeader: vi.fn(),
                sendFile: vi.fn(),
            };
            const next = vi.fn();

            await smartImageMiddleware(req, res, next);

            expect(res.sendFile).toHaveBeenCalledWith(path.resolve(fullFilePath));
            expect(res.setHeader).toHaveBeenCalledWith("Access-Control-Allow-Origin", "*");
            expect(next).not.toHaveBeenCalled();
        } finally {
            if (fs.existsSync(fullFilePath)) fs.unlinkSync(fullFilePath);
            if (fs.existsSync(testDir)) fs.rmdirSync(testDir);
        }
    });

    it("should fallback across branches when requested branch does not have the file", async () => {
        const actualCab = "HO-";
        const requestedCab = "P05";
        const testFile = "MAP-CROSS-BRANCH-0002.jpg";
        const actualDir = path.join(getPublicImageDir(), actualCab, "map");
        if (!fs.existsSync(actualDir)) {
            fs.mkdirSync(actualDir, { recursive: true });
        }
        const fullFilePath = path.join(actualDir, testFile);
        fs.writeFileSync(fullFilePath, "cross-branch-image");

        try {
            const req = {
                method: "GET",
                path: `/${requestedCab}/map/${testFile}`,
            };
            const res = {
                setHeader: vi.fn(),
                sendFile: vi.fn(),
            };
            const next = vi.fn();

            await smartImageMiddleware(req, res, next);

            expect(res.sendFile).toHaveBeenCalledWith(path.resolve(fullFilePath));
            expect(next).not.toHaveBeenCalled();
        } finally {
            if (fs.existsSync(fullFilePath)) fs.unlinkSync(fullFilePath);
            try {
                if (fs.existsSync(actualDir) && fs.readdirSync(actualDir).length === 0) {
                    fs.rmdirSync(actualDir);
                }
            } catch (_) {}
        }
    });
});
