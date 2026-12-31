const libExpress = require("express");
const {
    AUTHORITIES,
    USAGE_COMPLETED_PERCENT,
    USAGE_PAGE_SIZE,
    USAGE_MAX_PAGE_SIZE,
    USAGE_MAX_RANGE_DAYS,
} = require("../constants");
const requires_authority = require("../middlewares/requires_authority");
const { hasRequiredAuthority, formatAppDateTime } = require("../utils");
const { getUserById } = require("../db/users");
const {
    getDailyTotals,
    getModuleTotals,
    getMediaTotals,
    getSessions,
    getSessionsCount,
    getSittings,
    getSelfTestTotals,
    getOverview,
    getOverviewCount,
    getModuleUsage,
    getActions,
} = require("../db/usage");
const { getOnlineUserIds } = require("../libs/usage_tracker");
const { coveredPercent } = require("../libs/usage_rules");

const router = libExpress.Router();

function isCalendarDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

// ?from=&to=, both defaulting to today. Returns { from, to } or { error }.
function parseRange(query) {
    const today = formatAppDateTime().slice(0, 10);
    const from = String(query.from || today).trim();
    const to = String(query.to || today).trim();
    if (!isCalendarDate(from) || !isCalendarDate(to)) return { error: "Missing or Invalid Date" };
    if (from > to) return { error: "From Date Is After To Date" };
    if ((Date.parse(to) - Date.parse(from)) / 86400000 >= USAGE_MAX_RANGE_DAYS) return { error: "Date Range Is Too Long" };
    return { from, to };
}

function positiveInteger(value) {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? number : null;
}

// ?limit=&offSet=, the same names the other list APIs use.
function paging(query) {
    return {
        limit: Math.min(positiveInteger(query.limit) || USAGE_PAGE_SIZE, USAGE_MAX_PAGE_SIZE),
        offset: positiveInteger(query.offSet) || 0,
    };
}

// Everyone reads their own report. READ_USER is not enough for another user's, because students hold it.
function canReadReport(req, userId) {
    return Number(req.user?.id) === userId || hasRequiredAuthority(req.user?.authorities, AUTHORITIES.READ_USAGE_REPORT);
}

const forbidden = { error: `You Don't have authority ${AUTHORITIES.READ_USAGE_REPORT} to perform this operation` };

router.get("/users/:id/report", async (req, res) => {
    const userId = positiveInteger(req.params.id);
    if (!userId) {
        return res.status(400).json({ error: "Missing User Id" });
    }
    if (!canReadReport(req, userId)) {
        return res.status(403).json(forbidden);
    }
    const range = parseRange(req.query);
    if (range.error) {
        return res.status(400).json({ error: range.error });
    }

    const user = await getUserById({ id: userId });
    if (!user) {
        return res.status(400).json({ error: "User Not Exist" });
    }

    const filter = { user_id: userId, ...range };
    const [days, modules, media, actions, sittings, selfTests] = await Promise.all([
        getDailyTotals(filter),
        getModuleTotals(filter),
        getMediaTotals(filter),
        getActions(filter),
        getSittings(filter),
        getSelfTestTotals(filter),
    ]);

    const videos = media.map((item) => ({ ...item, covered_percent: coveredPercent(item.covered_length, item.total_length) }));
    const add = (key) => days.reduce((sum, day) => sum + Number(day[key] || 0), 0);
    const watched = videos.filter((item) => item.module === "VIDEO_LECTURE");
    // PDF time includes PDFs opened in a pop-up, which have no media id and so are not in the list.
    const pdfTime = modules.find((item) => item.module === "PDF");
    const playedTime = (module) => Number(modules.find((item) => item.module === module)?.watch_sec || 0);

    res.status(200).json({
        user: { id: user.id, full_name: user.full_name },
        ...range,
        totals: {
            active_sec: add("active_sec"),
            watch_sec: add("watch_sec"),
            idle_sec: add("idle_sec"),
            days_used: days.length,
            videos_opened: watched.length,
            videos_completed: watched.filter((item) => item.covered_percent >= USAGE_COMPLETED_PERCENT).length,
            pdfs_opened: videos.filter((item) => item.module === "PDF").length,
            pdf_sec: Number(pdfTime?.active_sec || 0),
            video_sec: playedTime("VIDEO_LECTURE"),
            audio_sec: playedTime("AUDIO"),
            self_test_sec: Number(selfTests.active_sec),
            self_tests: Number(selfTests.sittings),
        },
        days,
        modules,
        media: videos,
        sittings,
        actions,
    });
});

router.get("/users/:id/history", async (req, res) => {
    const userId = positiveInteger(req.params.id);
    if (!userId) {
        return res.status(400).json({ error: "Missing User Id" });
    }
    if (!canReadReport(req, userId)) {
        return res.status(403).json(forbidden);
    }
    const range = parseRange(req.query);
    if (range.error) {
        return res.status(400).json({ error: range.error });
    }

    const filter = { user_id: userId, ...range };
    const [recordsCount, dataSet] = await Promise.all([getSessionsCount(filter), getSessions({ ...filter, ...paging(req.query) })]);

    res.status(200).json({ recordsCount, dataSet });
});

router.get("/overview", requires_authority(AUTHORITIES.READ_USAGE_REPORT), async (req, res) => {
    const range = parseRange(req.query);
    if (range.error) {
        return res.status(400).json({ error: range.error });
    }

    const filter = { ...range, batch_id: positiveInteger(req.query.batch_id), role_id: positiveInteger(req.query.role_id) };
    const list = {
        ...filter,
        unused: req.query.unused === "1",
        search: String(req.query.search || "")
            .trim()
            .slice(0, 64),
    };

    const [recordsCount, rows, modules] = await Promise.all([
        getOverviewCount(list),
        getOverview({ ...list, ...paging(req.query) }),
        getModuleUsage(filter),
    ]);
    const online = new Set(getOnlineUserIds());

    res.status(200).json({
        recordsCount,
        dataSet: rows.map((row) => ({ ...row, online: online.has(row.user_id) })),
        modules,
        online_count: online.size,
    });
});

module.exports = router;
