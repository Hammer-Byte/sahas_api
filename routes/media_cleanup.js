const libExpress = require("express");
const { buildMediaCleanupDecisions, CleanupBlockedError } = require("../db/media_cleanup");
const { logger } = require("sahas_utils");

const router = libExpress.Router();

/**
 * POST /
 * Body: ["file1.mp4", "file2.pdf", ...]
 * Response: [{ file, delete }, ...]
 * Unauthenticated — called by CDN bucket_optimizer.sh (internal).
 * Blocked unless ALLOW_CDN_CLEANUP=true.
 */
router.post("/", async (req, res) => {
    const filenames = req.body;

    if (!Array.isArray(filenames)) {
        return res.status(400).json({ error: "Body must be a JSON array of filenames" });
    }

    if (!filenames.length) {
        return res.status(200).json([]);
    }

    const cleaned = [];
    for (const item of filenames) {
        if (typeof item !== "string" || !item.trim()) {
            return res.status(400).json({ error: "Each filename must be a non-empty string" });
        }
        const file = item.trim();
        if (file.includes("/") || file.includes("\\") || file === "." || file === "..") {
            return res.status(400).json({ error: `Unsafe filename: ${file}` });
        }
        cleaned.push(file);
    }

    try {
        const decisions = await buildMediaCleanupDecisions(cleaned);
        return res.status(200).json(decisions);
    } catch (error) {
        if (error instanceof CleanupBlockedError || error?.name === "CleanupBlockedError") {
            logger.error(`media-cleanup blocked: ${error.message}`);
            return res.status(error.statusCode || 403).json({ error: error.message });
        }
        logger.error(`media-cleanup: ${error}`);
        return res.status(500).json({ error: "Failed to evaluate media cleanup" });
    }
});

module.exports = router;
