const libExpress = require("express");
const { validateRequestBody } = require("sahas_utils");
const { AUTHORITIES } = require("../constants");
const requires_authority = require("../middlewares/requires_authority");
const { hasRequiredAuthority } = require("../utils");
const {
    getAllBatches,
    getBatchesByBranchId,
    getBatchesControlledOnlyByUserId,
    getControlledBatchIdsByUserId,
    getBatchById,
    getUsersByBatchId,
    getBatchUserIds,
    isBatchController,
} = require("../db/batches");
const {
    getBatchScheduleByBatchId,
    upsertBatchSchedule,
    ensureScheduleColumns,
} = require("../db/batch_schedule");
const {
    parseDueDate,
    getLecturesByBatchId,
    getLectureById,
    getLecturesByTeacherId,
    getOverlappingLectures,
    addLecture,
    updateLecturePlanById,
    updateLectureDeliveryById,
    deleteLectureById,
    getHomeworksByLectureId,
    getHomeworkById,
    addHomework,
    getHwStatusByLectureId,
    getHwHistoryByLectureAndUser,
    upsertHwStatus,
    addHwHistory,
    ensurePendingHwForActiveStudents,
    getPunishmentsByLectureId,
    getPunishmentById,
    getPunishmentsFiltered,
    addPunishment,
    updatePunishmentById,
    deletePunishmentsByLectureId,
    deleteHwByLectureId,
} = require("../db/batch_lectures");
const {
    getGlobalTemplates,
    getTemplateById,
    getTemplateDetail,
    addGlobalTemplate,
    updateTemplateById,
    deleteTemplateById,
    replaceTemplateSlots,
    duplicateTemplate,
} = require("../db/batch_lecture_templates");
const {
    getOtherSubjects,
    getOtherSubjectById,
    getOtherSubjectByTitle,
    addOtherSubject,
    updateOtherSubjectById,
    deleteOtherSubjectById,
} = require("../db/batch_lecture_other_subjects");
const { getBatchTestSubjectsByCourseId } = require("../db/batch_tests");
const { getSubjectById } = require("../db/subjects");
const { createNotificationsForUsers, getAlertTypeId, getWarningTypeId } = require("../libs/notifications");

const router = libExpress.Router();

const LECTURE_STATUSES = ["PLANNED", "CONDUCTED", "CANCELLED", "CHANGED"];
const HW_STATUSES = ["PENDING", "DONE", "NOT_DONE"];

function canSeeAllScheduleBatches(req) {
    const roles = req?.user?.roles || [];
    return roles.includes("ADMIN") || roles.includes("DEVELOPER");
}

async function userControlsBatch(req, batch_id) {
    if (!req.user?.id || batch_id == null) return false;
    return isBatchController({ batch_id, user_id: req.user.id });
}

/** Read access to a batch schedule (page authority already required on most routes). */
async function assertCanAccessBatchSchedule(req, res, batch_id) {
    if (canSeeAllScheduleBatches(req)) return true;
    if (await userControlsBatch(req, batch_id)) return true;
    res.status(403).json({ error: "You Don't have access to this batch schedule" });
    return false;
}

/** Create/update/delete lectures & templates: authority OR Admin/Developer OR controller. */
async function canMutateBatchSchedule(req, batch_id, authority) {
    if (authority && hasRequiredAuthority(req.user?.authorities, authority)) return true;
    if (canSeeAllScheduleBatches(req)) return true;
    return userControlsBatch(req, batch_id);
}

async function canManageDelivery(req, lecture) {
    if (hasRequiredAuthority(req.user?.authorities, AUTHORITIES.MANAGE_BATCH_LECTURE_DELIVERY)) return true;
    if (Number(lecture?.teacher_id) === Number(req.user?.id)) return true;
    if (canSeeAllScheduleBatches(req)) return true;
    return userControlsBatch(req, lecture?.batch_id);
}

async function canManageHomework(req, lecture) {
    if (hasRequiredAuthority(req.user?.authorities, AUTHORITIES.MANAGE_BATCH_LECTURE_HOMEWORK)) return true;
    if (Number(lecture?.teacher_id) === Number(req.user?.id)) return true;
    if (canSeeAllScheduleBatches(req)) return true;
    return userControlsBatch(req, lecture?.batch_id);
}

async function canManagePunishment(req, lecture) {
    if (hasRequiredAuthority(req.user?.authorities, AUTHORITIES.MANAGE_BATCH_LECTURE_PUNISHMENT)) return true;
    if (Number(lecture?.teacher_id) === Number(req.user?.id)) return true;
    if (canSeeAllScheduleBatches(req)) return true;
    return userControlsBatch(req, lecture?.batch_id);
}

/** Middleware: CREATE/UPDATE/DELETE authority OR Admin/Developer OR batch controller. */
function requireLectureMutate(authority) {
    return async (req, res, next) => {
        try {
            const batchId = req.params.batchId;
            if (await canMutateBatchSchedule(req, batchId, authority)) return next();
            return res.status(403).json({ error: "You Don't have authority for this batch schedule action" });
        } catch (error) {
            return res.status(500).json({ error: "Authority check failed" });
        }
    };
}

/** Global template catalog: authority OR Admin/Developer only (no controller-only bypass). */
function canMutateGlobalTemplate(req, authority) {
    if (authority && hasRequiredAuthority(req.user?.authorities, authority)) return true;
    return canSeeAllScheduleBatches(req);
}

function requireGlobalTemplateMutate(authority) {
    return (req, res, next) => {
        if (canMutateGlobalTemplate(req, authority)) return next();
        return res.status(403).json({ error: "You Don't have authority for this timetable template action" });
    };
}

function normalizeTime(value) {
    if (!value) return null;
    const raw = String(value).trim();
    if (/^\d{2}:\d{2}$/.test(raw)) return `${raw}:00`;
    if (/^\d{2}:\d{2}:\d{2}$/.test(raw)) return raw;
    return null;
}

function parseOptionalPositiveId(value) {
    if (value == null || value === "") return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n;
}

/**
 * Resolve subject_id XOR other_subject_id (or neither → TBD).
 * Returns { ok, error, subject, subject_id, other_subject_id } or null error when ok.
 */
async function resolveLectureSubjectFields(body) {
    const subject_id = parseOptionalPositiveId(body?.subject_id);
    const other_subject_id = parseOptionalPositiveId(body?.other_subject_id);
    if (subject_id && other_subject_id) {
        return { ok: false, error: "Provide subject_id or other_subject_id, not both" };
    }
    if (other_subject_id) {
        const other = await getOtherSubjectById({ id: other_subject_id });
        if (!other || !other.active) {
            return { ok: false, error: "Other Subject Not Exist" };
        }
        return {
            ok: true,
            subject: String(other.title || "").trim() || "TBD",
            subject_id: null,
            other_subject_id,
        };
    }
    if (subject_id) {
        const subjectRow = await getSubjectById({ id: subject_id });
        if (!subjectRow) {
            return { ok: false, error: "Subject Not Exist" };
        }
        return {
            ok: true,
            subject: String(subjectRow.title || body?.subject || "").trim() || "TBD",
            subject_id,
            other_subject_id: null,
        };
    }
    const fallback = String(body?.subject || "").trim();
    return {
        ok: true,
        subject: fallback || "TBD",
        subject_id: null,
        other_subject_id: null,
    };
}

async function buildLectureDetail(lecture, { includeAllHw = false, forUserId = null } = {}) {
    if (!lecture) return null;
    const detail = { ...lecture };
    const homeworks = await getHomeworksByLectureId({ lecture_id: lecture.id });
    detail.homeworks = homeworks || [];
    if (includeAllHw) {
        detail.homework_statuses = await getHwStatusByLectureId({ lecture_id: lecture.id });
        detail.punishments = await getPunishmentsByLectureId({ lecture_id: lecture.id });
    } else if (forUserId != null) {
        const allStatuses = await getHwStatusByLectureId({ lecture_id: lecture.id });
        detail.my_homeworks = (homeworks || []).map((hw) => {
            const statusRow = (allStatuses || []).find(
                (row) => Number(row.homework_id) === Number(hw.id) && Number(row.user_id) === Number(forUserId),
            );
            return { ...hw, my_status: statusRow || null };
        });
        detail.my_homework = detail.my_homeworks[0]?.my_status || null;
        detail.my_homework_history = await getHwHistoryByLectureAndUser({
            lecture_id: lecture.id,
            user_id: forUserId,
        });
        detail.my_punishments = (await getPunishmentsByLectureId({ lecture_id: lecture.id })).filter(
            (row) => Number(row.user_id) === Number(forUserId),
        );
    }
    return detail;
}

function addDaysYmd(ymd, days) {
    const [y, m, d] = String(ymd).slice(0, 10).split("-").map(Number);
    const date = new Date(y, m - 1, d);
    date.setDate(date.getDate() + days);
    const yy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    return `${yy}-${mm}-${dd}`;
}

function weekStartFromDate(ymd) {
    const [y, m, d] = String(ymd).slice(0, 10).split("-").map(Number);
    const date = new Date(y, m - 1, d);
    const weekday = date.getDay(); // 0 Sun
    return addDaysYmd(ymd, -weekday);
}

router.get("/batches", requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE), async (req, res) => {
    const branch_id =
        req.query.branch_id != null && req.query.branch_id !== "" ? Number(req.query.branch_id) : null;
    if (canSeeAllScheduleBatches(req)) {
        if (Number.isFinite(branch_id)) {
            return res.status(200).json(await getBatchesByBranchId({ branch_id }));
        }
        return res.status(200).json(await getAllBatches());
    }
    return res.status(200).json(
        await getBatchesControlledOnlyByUserId({
            user_id: req.user.id,
            branch_id: Number.isFinite(branch_id) ? branch_id : null,
        }),
    );
});

router.get(
    "/batches/:batchId/weekly",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    async (req, res) => {
        const batch = await getBatchById({ id: req.params.batchId });
        if (!batch) return res.status(400).json({ error: "Batch Not Exist" });
        if (!(await assertCanAccessBatchSchedule(req, res, req.params.batchId))) return;
        await ensureScheduleColumns();
        return res.status(200).json(await getBatchScheduleByBatchId({ batch_id: req.params.batchId }));
    },
);

router.put("/batches/:batchId/weekly", async (req, res) => {
    const canEdit =
        (await canMutateBatchSchedule(req, req.params.batchId, AUTHORITIES.UPDATE_BATCH_LECTURE)) ||
        hasRequiredAuthority(req.user?.authorities, AUTHORITIES.UPDATE_BATCH);
    if (!canEdit) {
        return res.status(403).json({ error: "You Don't have authority to update weekly schedule" });
    }
    const batch = await getBatchById({ id: req.params.batchId });
    if (!batch) return res.status(400).json({ error: "Batch Not Exist" });
    if (!Array.isArray(req.body?.days) || req.body.days.length !== 7) {
        return res.status(400).json({ error: "Expected 7 weekday schedule rows" });
    }
    const columnsReady = await ensureScheduleColumns();
    if (!columnsReady) return res.status(500).json({ error: "Schedule columns not ready" });
    const ok = await upsertBatchSchedule({ batch_id: req.params.batchId, days: req.body.days });
    if (!ok) return res.status(400).json({ error: "Failed To Update Weekly Schedule" });
    return res.status(200).json(await getBatchScheduleByBatchId({ batch_id: req.params.batchId }));
});

router.get(
    "/batches/:batchId/subjects",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    async (req, res) => {
        const batch = await getBatchById({ id: req.params.batchId });
        if (!batch) return res.status(400).json({ error: "Batch Not Exist" });
        if (!(await assertCanAccessBatchSchedule(req, res, req.params.batchId))) return;

        // Prefer explicit query; otherwise use the batch's course (timetable is batch-scoped)
        const fromQuery = req.query.course_id != null ? Number(req.query.course_id) : null;
        const fromBatch = batch.course_id != null ? Number(batch.course_id) : null;
        const course_id = Number.isFinite(fromQuery) && fromQuery > 0 ? fromQuery : fromBatch;
        if (!Number.isFinite(course_id) || course_id <= 0) {
            // Course optional on lectures — empty subject list until Category→Course selected
            return res.status(200).json([]);
        }

        return res.status(200).json(await getBatchTestSubjectsByCourseId({ course_id }));
    },
);

/** Other subjects (non-academic lecture types). */
router.get("/other-subjects", requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE), async (req, res) => {
    const activeOnly = String(req.query?.active ?? "1") !== "0";
    return res.status(200).json(await getOtherSubjects({ activeOnly }));
});

router.post(
    "/other-subjects",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    requireGlobalTemplateMutate(AUTHORITIES.CREATE_BATCH_LECTURE),
    async (req, res) => {
        const title = String(req.body?.title || "").trim();
        if (!title) {
            return res.status(400).json({ error: "title is required" });
        }
        const existing = await getOtherSubjectByTitle({ title });
        if (existing) {
            return res.status(400).json({ error: "Other Subject title already exists" });
        }
        const id = await addOtherSubject({
            title,
            active: req.body?.active !== false,
            created_by: req.user?.id,
        });
        if (!id) return res.status(400).json({ error: "Failed To Create Other Subject" });
        return res.status(201).json(await getOtherSubjectById({ id }));
    },
);

router.patch(
    "/other-subjects/:id",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    requireGlobalTemplateMutate(AUTHORITIES.UPDATE_BATCH_LECTURE),
    async (req, res) => {
        const existing = await getOtherSubjectById({ id: req.params.id });
        if (!existing) return res.status(400).json({ error: "Other Subject Not Exist" });
        const title = String(req.body?.title ?? existing.title).trim();
        if (!title) return res.status(400).json({ error: "title is required" });
        const dup = await getOtherSubjectByTitle({ title });
        if (dup && Number(dup.id) !== Number(existing.id)) {
            return res.status(400).json({ error: "Other Subject title already exists" });
        }
        const active = req.body?.active !== undefined ? !!req.body.active : !!existing.active;
        const ok = await updateOtherSubjectById({
            id: existing.id,
            title,
            active,
            updated_by: req.user?.id,
        });
        if (!ok) return res.status(400).json({ error: "Failed To Update Other Subject" });
        return res.status(200).json(await getOtherSubjectById({ id: existing.id }));
    },
);

router.delete(
    "/other-subjects/:id",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    requireGlobalTemplateMutate(AUTHORITIES.DELETE_BATCH_LECTURE),
    async (req, res) => {
        const existing = await getOtherSubjectById({ id: req.params.id });
        if (!existing) return res.status(400).json({ error: "Other Subject Not Exist" });
        const ok = await deleteOtherSubjectById({ id: existing.id });
        if (!ok) return res.status(400).json({ error: "Failed To Delete Other Subject" });
        return res.status(200).json({ deleted: true, id: existing.id });
    },
);

/** Global timetable templates (shared catalog). */
router.get("/lecture-templates", requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE), async (req, res) => {
    const type = req.query?.type ? String(req.query.type).toUpperCase() : null;
    const activeOnly = String(req.query?.active ?? "1") !== "0";
    const templates = await getGlobalTemplates({
        type: type && ["DAY", "WEEK"].includes(type) ? type : null,
        activeOnly,
    });
    return res.status(200).json(templates);
});

router.post(
    "/lecture-templates",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    requireGlobalTemplateMutate(AUTHORITIES.CREATE_BATCH_LECTURE),
    async (req, res) => {
        const title = String(req.body?.title || "").trim();
        const type = String(req.body?.type || "").toUpperCase();
        if (!title || !["DAY", "WEEK"].includes(type)) {
            return res.status(400).json({ error: "title and type (DAY|WEEK) are required" });
        }
        const id = await addGlobalTemplate({
            title,
            type,
            created_by: req.user?.id,
        });
        if (!id) return res.status(400).json({ error: "Failed To Create Template" });
        if (Array.isArray(req.body?.slots)) {
            await replaceTemplateSlots({ template_id: id, slots: req.body.slots });
        }
        return res.status(201).json(await getTemplateDetail({ id }));
    },
);

router.get(
    "/lecture-templates/:templateId",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    async (req, res) => {
        const detail = await getTemplateDetail({ id: req.params.templateId });
        if (!detail) return res.status(400).json({ error: "Template Not Exist" });
        return res.status(200).json(detail);
    },
);

router.patch(
    "/lecture-templates/:templateId",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    requireGlobalTemplateMutate(AUTHORITIES.UPDATE_BATCH_LECTURE),
    async (req, res) => {
        const existing = await getTemplateById({ id: req.params.templateId });
        if (!existing) return res.status(400).json({ error: "Template Not Exist" });
        const title = String(req.body?.title || existing.title).trim();
        const type = String(req.body?.type || existing.type).toUpperCase();
        if (!title || !["DAY", "WEEK"].includes(type)) {
            return res.status(400).json({ error: "Invalid title or type" });
        }
        const ok = await updateTemplateById({
            id: existing.id,
            title,
            type,
            active: req.body?.active !== undefined ? !!req.body.active : existing.active,
            updated_by: req.user?.id,
        });
        if (!ok) return res.status(400).json({ error: "Failed To Update Template" });
        if (Array.isArray(req.body?.slots)) {
            await replaceTemplateSlots({ template_id: existing.id, slots: req.body.slots });
        }
        return res.status(200).json(await getTemplateDetail({ id: existing.id }));
    },
);

router.put(
    "/lecture-templates/:templateId/slots",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    requireGlobalTemplateMutate(AUTHORITIES.UPDATE_BATCH_LECTURE),
    async (req, res) => {
        const existing = await getTemplateById({ id: req.params.templateId });
        if (!existing) return res.status(400).json({ error: "Template Not Exist" });
        if (!Array.isArray(req.body?.slots)) {
            return res.status(400).json({ error: "slots array required" });
        }
        const ok = await replaceTemplateSlots({ template_id: existing.id, slots: req.body.slots });
        if (!ok) return res.status(400).json({ error: "Failed To Save Slots" });
        return res.status(200).json(await getTemplateDetail({ id: existing.id }));
    },
);

router.delete(
    "/lecture-templates/:templateId",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    requireGlobalTemplateMutate(AUTHORITIES.DELETE_BATCH_LECTURE),
    async (req, res) => {
        const existing = await getTemplateById({ id: req.params.templateId });
        if (!existing) return res.status(400).json({ error: "Template Not Exist" });
        const ok = await deleteTemplateById({ id: existing.id });
        if (!ok) return res.status(400).json({ error: "Failed To Delete Template" });
        return res.status(204).end();
    },
);

router.post(
    "/lecture-templates/:templateId/copy",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    requireGlobalTemplateMutate(AUTHORITIES.CREATE_BATCH_LECTURE),
    async (req, res) => {
        const title = req.body?.title != null ? String(req.body.title).trim() : null;
        const copied = await duplicateTemplate({
            id: req.params.templateId,
            title: title || null,
            created_by: req.user?.id,
        });
        if (!copied) return res.status(400).json({ error: "Failed To Copy Template" });
        return res.status(201).json(copied);
    },
);

/** Apply a global template into a batch (controllers may apply on their batches). */
router.post(
    "/batches/:batchId/lecture-templates/:templateId/apply",
    requireLectureMutate(AUTHORITIES.CREATE_BATCH_LECTURE),
    async (req, res) => {
        const batch = await getBatchById({ id: req.params.batchId });
        if (!batch) return res.status(400).json({ error: "Batch Not Exist" });
        if (!(await assertCanAccessBatchSchedule(req, res, req.params.batchId))) return;
        const detail = await getTemplateDetail({ id: req.params.templateId });
        if (!detail) {
            return res.status(400).json({ error: "Template Not Exist" });
        }

        // Prefer editable slots from client (template is time prefill only)
        const slots = Array.isArray(req.body?.slots) && req.body.slots.length
            ? req.body.slots
            : detail.slots || [];
        if (!slots.length) {
            return res.status(400).json({ error: "No slots to create" });
        }

        const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "").slice(0, 10));
        const created = [];
        const skipped = [];

        const createOne = async (lecture_date, slot) => {
            const start_time = normalizeTime(slot.start_time);
            const end_time = normalizeTime(slot.end_time);
            if (!start_time || !end_time) {
                skipped.push({ reason: "invalid_time", slot, lecture_date });
                return;
            }
            const resolved = await resolveLectureSubjectFields(slot);
            if (!resolved.ok) {
                skipped.push({ reason: resolved.error || "invalid_subject", slot, lecture_date });
                return;
            }
            const teacher_id = parseOptionalPositiveId(slot.teacher_id);
            const id = await addLecture({
                batch_id: req.params.batchId,
                lecture_date,
                lecture_number: Number(slot.lecture_number) || 1,
                start_time,
                end_time,
                subject: resolved.subject,
                subject_id: resolved.subject_id,
                other_subject_id: resolved.other_subject_id,
                teacher_id,
                external_teacher_name: slot.external_teacher_name,
                external_teacher_topic: slot.external_teacher_topic,
                external_teacher_topic_taught: slot.external_teacher_topic_taught,
                created_by: req.user?.id,
            });
            if (id) created.push(id);
            else skipped.push({ reason: "duplicate_or_failed", slot, lecture_date });
        };

        if (detail.type === "DAY") {
            const date = String(req.body?.date || "").slice(0, 10);
            if (!isYmd(date)) {
                return res.status(400).json({ error: "date (YYYY-MM-DD) is required for DAY templates" });
            }
            for (const slot of slots) {
                await createOne(date, slot);
            }
        } else {
            const from = String(req.body?.from || req.body?.week_start || req.body?.date || "").slice(0, 10);
            const to = String(req.body?.to || req.body?.week_end || from).slice(0, 10);
            if (!isYmd(from) || !isYmd(to)) {
                return res.status(400).json({ error: "from and to (YYYY-MM-DD) are required for WEEK templates" });
            }
            if (from > to) {
                return res.status(400).json({ error: "from must be on or before to" });
            }

            // Walk each calendar day in [from, to]; match WEEK slots by weekday
            let cursor = from;
            let guard = 0;
            while (cursor <= to && guard < 400) {
                const [y, m, d] = cursor.split("-").map(Number);
                const weekday = new Date(y, m - 1, d).getDay(); // 0 Sun … 6 Sat
                const daySlots = slots.filter((slot) => Number(slot.weekday) === weekday);
                for (const slot of daySlots) {
                    await createOne(cursor, slot);
                }
                cursor = addDaysYmd(cursor, 1);
                guard += 1;
            }
        }

        if (created.length) {
            const user_ids = await getBatchUserIds({ batch_id: req.params.batchId, include_left: false });
            await createNotificationsForUsers({
                user_ids,
                title: "Lectures were scheduled",
                description: `${created.length} lecture(s) added for batch "${batch.title}" from template "${detail.title}".`,
                type_id: await getAlertTypeId(),
                created_by: req.user?.id,
            });
        }

        return res.status(201).json({
            created_count: created.length,
            skipped_count: skipped.length,
            created_ids: created,
            skipped,
            from: detail.type === "WEEK" ? String(req.body?.from || req.body?.date || "").slice(0, 10) : null,
            to: detail.type === "WEEK" ? String(req.body?.to || req.body?.from || req.body?.date || "").slice(0, 10) : null,
        });
    },
);

router.get(
    "/batches/:batchId/lectures",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    async (req, res) => {
        const batch = await getBatchById({ id: req.params.batchId });
        if (!batch) return res.status(400).json({ error: "Batch Not Exist" });
        if (!(await assertCanAccessBatchSchedule(req, res, req.params.batchId))) return;
        const lectures = await getLecturesByBatchId({
            batch_id: req.params.batchId,
            from: req.query.from || null,
            to: req.query.to || null,
        });
        return res.status(200).json(lectures);
    },
);

router.get(
    "/batches/:batchId/lectures/:lectureId",
    requires_authority(AUTHORITIES.USE_PAGE_BATCH_SCHEDULE),
    async (req, res) => {
        const lecture = await getLectureById({ id: req.params.lectureId });
        if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
            return res.status(400).json({ error: "Lecture Not Exist" });
        }
        if (!(await assertCanAccessBatchSchedule(req, res, req.params.batchId))) return;
        return res.status(200).json(await buildLectureDetail(lecture, { includeAllHw: true }));
    },
);

router.post("/batches/:batchId/lectures", requireLectureMutate(AUTHORITIES.CREATE_BATCH_LECTURE), async (req, res) => {
    const batch = await getBatchById({ id: req.params.batchId });
    if (!batch) return res.status(400).json({ error: "Batch Not Exist" });

    const requiredBodyFields = ["lecture_date", "lecture_number", "start_time", "end_time"];
    const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(
        req.body,
        requiredBodyFields,
    );
    if (!isRequestBodyValid) {
        return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
    }

    const resolved = await resolveLectureSubjectFields(req.body);
    if (!resolved.ok) {
        return res.status(400).json({ error: resolved.error });
    }

    const start_time = normalizeTime(validatedRequestBody.start_time);
    const end_time = normalizeTime(validatedRequestBody.end_time);
    if (!start_time || !end_time) {
        return res.status(400).json({ error: "Invalid start_time or end_time" });
    }
    if (start_time >= end_time) {
        return res.status(400).json({ error: "end_time must be after start_time" });
    }

    const overlaps = await getOverlappingLectures({
        batch_id: req.params.batchId,
        lecture_date: validatedRequestBody.lecture_date,
        start_time,
        end_time,
    });

    const teacher_id = parseOptionalPositiveId(req.body?.teacher_id);
    const id = await addLecture({
        batch_id: req.params.batchId,
        lecture_date: validatedRequestBody.lecture_date,
        lecture_number: Number(validatedRequestBody.lecture_number),
        start_time,
        end_time,
        subject: resolved.subject,
        subject_id: resolved.subject_id,
        other_subject_id: resolved.other_subject_id,
        teacher_id,
        external_teacher_name: req.body?.external_teacher_name,
        external_teacher_topic: req.body?.external_teacher_topic,
        external_teacher_topic_taught: req.body?.external_teacher_topic_taught,
        created_by: req.user?.id,
    });
    if (!id) {
        return res.status(400).json({ error: "Failed To Create Lecture (check unique lecture number)" });
    }

    const lecture = await getLectureById({ id });
    const user_ids = await getBatchUserIds({ batch_id: req.params.batchId, include_left: false });
    await createNotificationsForUsers({
        user_ids,
        title: "A lecture was scheduled",
        description: `${lecture.subject_display || lecture.subject} on ${lecture.lecture_date} for batch "${batch.title}".`,
        type_id: await getAlertTypeId(),
        created_by: req.user?.id,
    });

    const payload = await buildLectureDetail(lecture, { includeAllHw: true });
    if (overlaps?.length) {
        payload.overlap_warning = overlaps;
    }
    return res.status(201).json(payload);
});

router.patch(
    "/batches/:batchId/lectures/:lectureId",
    requireLectureMutate(AUTHORITIES.UPDATE_BATCH_LECTURE),
    async (req, res) => {
        const lecture = await getLectureById({ id: req.params.lectureId });
        if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
            return res.status(400).json({ error: "Lecture Not Exist" });
        }

        const requiredBodyFields = ["lecture_date", "lecture_number", "start_time", "end_time"];
        const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(
            req.body,
            requiredBodyFields,
        );
        if (!isRequestBodyValid) {
            return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
        }

        const resolved = await resolveLectureSubjectFields(req.body);
        if (!resolved.ok) {
            return res.status(400).json({ error: resolved.error });
        }

        const start_time = normalizeTime(validatedRequestBody.start_time);
        const end_time = normalizeTime(validatedRequestBody.end_time);
        if (!start_time || !end_time || start_time >= end_time) {
            return res.status(400).json({ error: "Invalid lecture times" });
        }

        const overlaps = await getOverlappingLectures({
            batch_id: req.params.batchId,
            lecture_date: validatedRequestBody.lecture_date,
            start_time,
            end_time,
            exclude_id: lecture.id,
        });

        // teacher_id: explicit null/empty clears; omit keeps previous when key absent
        let teacher_id;
        if (Object.prototype.hasOwnProperty.call(req.body || {}, "teacher_id")) {
            teacher_id = parseOptionalPositiveId(req.body.teacher_id);
        } else {
            teacher_id = parseOptionalPositiveId(lecture.teacher_id);
        }

        const ok = await updateLecturePlanById({
            id: lecture.id,
            lecture_date: validatedRequestBody.lecture_date,
            lecture_number: Number(validatedRequestBody.lecture_number),
            start_time,
            end_time,
            subject: resolved.subject,
            subject_id: resolved.subject_id,
            other_subject_id: resolved.other_subject_id,
            teacher_id,
            external_teacher_name:
                req.body?.external_teacher_name !== undefined
                    ? req.body.external_teacher_name
                    : lecture.external_teacher_name,
            external_teacher_topic:
                req.body?.external_teacher_topic !== undefined
                    ? req.body.external_teacher_topic
                    : lecture.external_teacher_topic,
            external_teacher_topic_taught:
                req.body?.external_teacher_topic_taught !== undefined
                    ? req.body.external_teacher_topic_taught
                    : lecture.external_teacher_topic_taught,
            updated_by: req.user?.id,
        });
        if (!ok) return res.status(400).json({ error: "Failed To Update Lecture" });

        const updated = await getLectureById({ id: lecture.id });
        const batch = await getBatchById({ id: req.params.batchId });
        const user_ids = await getBatchUserIds({ batch_id: req.params.batchId, include_left: false });
        await createNotificationsForUsers({
            user_ids,
            title: "A lecture schedule was updated",
            description: `${updated.subject_display || updated.subject} on ${updated.lecture_date} for batch "${batch?.title || ""}" was updated.`,
            type_id: await getAlertTypeId(),
            created_by: req.user?.id,
        });

        const payload = await buildLectureDetail(updated, { includeAllHw: true });
        if (overlaps?.length) payload.overlap_warning = overlaps;
        return res.status(200).json(payload);
    },
);

router.delete(
    "/batches/:batchId/lectures/:lectureId",
    requireLectureMutate(AUTHORITIES.DELETE_BATCH_LECTURE),
    async (req, res) => {
        const lecture = await getLectureById({ id: req.params.lectureId });
        if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
            return res.status(400).json({ error: "Lecture Not Exist" });
        }
        await deleteHwByLectureId({ lecture_id: lecture.id });
        await deletePunishmentsByLectureId({ lecture_id: lecture.id });
        const ok = await deleteLectureById({ id: lecture.id });
        if (!ok) return res.status(400).json({ error: "Failed To Delete Lecture" });
        return res.status(204).end();
    },
);

router.patch("/batches/:batchId/lectures/:lectureId/delivery", async (req, res) => {
    const lecture = await getLectureById({ id: req.params.lectureId });
    if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
        return res.status(400).json({ error: "Lecture Not Exist" });
    }
    if (!(await canManageDelivery(req, lecture))) {
        return res.status(403).json({ error: "You Don't have authority to update lecture delivery" });
    }

    const status = String(req.body.status || lecture.status).toUpperCase();
    if (!LECTURE_STATUSES.includes(status)) {
        return res.status(400).json({ error: "Invalid status" });
    }
    if ((status === "CANCELLED" || status === "CHANGED") && !String(req.body.change_reason || "").trim()) {
        return res.status(400).json({ error: "change_reason is required for CANCELLED or CHANGED" });
    }

    const ok = await updateLectureDeliveryById({
        id: lecture.id,
        status,
        change_reason:
            req.body.change_reason !== undefined ? req.body.change_reason || null : lecture.change_reason,
        topic_taught: req.body.topic_taught !== undefined ? req.body.topic_taught || null : lecture.topic_taught,
        homework_given: lecture.homework_given,
        homework_tentative_minutes: lecture.homework_tentative_minutes,
        updated_by: req.user?.id,
    });
    if (!ok) return res.status(400).json({ error: "Failed To Update Delivery" });

    const updated = await getLectureById({ id: lecture.id });
    if (status === "CANCELLED" || status === "CHANGED") {
        const batch = await getBatchById({ id: lecture.batch_id });
        const user_ids = await getBatchUserIds({ batch_id: lecture.batch_id, include_left: false });
        await createNotificationsForUsers({
            user_ids,
            title: status === "CANCELLED" ? "A lecture was cancelled" : "A lecture was changed",
            description: `${updated.subject_display || updated.subject} on ${updated.lecture_date}: ${updated.change_reason || ""}`.trim(),
            type_id: await getWarningTypeId(),
            created_by: req.user?.id,
        });
    }

    return res.status(200).json(await buildLectureDetail(updated, { includeAllHw: true }));
});

router.get("/batches/:batchId/lectures/:lectureId/homeworks", async (req, res) => {
    const lecture = await getLectureById({ id: req.params.lectureId });
    if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
        return res.status(400).json({ error: "Lecture Not Exist" });
    }
    if (
        !(await canManageHomework(req, lecture)) &&
        !hasRequiredAuthority(req.user?.authorities, AUTHORITIES.USE_PAGE_BATCH_SCHEDULE) &&
        !(await userControlsBatch(req, lecture.batch_id))
    ) {
        return res.status(403).json({ error: "You Don't have authority to view homework" });
    }
    const homeworks = await getHomeworksByLectureId({ lecture_id: lecture.id });
    return res.status(200).json(homeworks);
});

router.post("/batches/:batchId/lectures/:lectureId/homeworks", async (req, res) => {
    const lecture = await getLectureById({ id: req.params.lectureId });
    if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
        return res.status(400).json({ error: "Lecture Not Exist" });
    }
    if (!(await canManageHomework(req, lecture))) {
        return res.status(403).json({ error: "You Don't have authority to manage homework" });
    }
    const work_text = String(req.body?.work_text || "").trim();
    if (!work_text) return res.status(400).json({ error: "work_text is required" });
    const tentative_minutes =
        req.body?.tentative_minutes == null || req.body?.tentative_minutes === ""
            ? null
            : Number(req.body.tentative_minutes);
    const dueParsed = parseDueDate(req.body?.due_date);
    if (dueParsed === undefined) {
        return res.status(400).json({ error: "due_date must be YYYY-MM-DD" });
    }
    const homework_id = await addHomework({
        lecture_id: lecture.id,
        work_text,
        tentative_minutes: Number.isFinite(tentative_minutes) ? tentative_minutes : null,
        due_date: dueParsed,
        created_by: req.user?.id,
    });
    if (!homework_id) return res.status(400).json({ error: "Failed To Add Homework" });

    // Keep legacy column in sync with latest homework text for older clients
    await updateLectureDeliveryById({
        id: lecture.id,
        status: lecture.status,
        change_reason: lecture.change_reason,
        topic_taught: lecture.topic_taught,
        homework_given: work_text,
        homework_tentative_minutes: Number.isFinite(tentative_minutes) ? tentative_minutes : null,
        updated_by: req.user?.id,
    });

    await ensurePendingHwForActiveStudents({
        lecture_id: lecture.id,
        batch_id: lecture.batch_id,
        homework_id,
        updated_by: req.user?.id,
    });

    const homework = await getHomeworkById({ id: homework_id });
    const statuses = await getHwStatusByLectureId({ lecture_id: lecture.id, homework_id });
    return res.status(201).json({ ...homework, statuses });
});

router.put("/batches/:batchId/lectures/:lectureId/homeworks/:homeworkId/status", async (req, res) => {
    const lecture = await getLectureById({ id: req.params.lectureId });
    if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
        return res.status(400).json({ error: "Lecture Not Exist" });
    }
    if (!(await canManageHomework(req, lecture))) {
        return res.status(403).json({ error: "You Don't have authority to manage homework" });
    }
    const homework = await getHomeworkById({ id: req.params.homeworkId });
    if (!homework || Number(homework.lecture_id) !== Number(lecture.id)) {
        return res.status(400).json({ error: "Homework Not Exist" });
    }

    const items = Array.isArray(req.body?.items) ? req.body.items : [req.body];
    const students = await getUsersByBatchId({ batch_id: lecture.batch_id });
    const activeIds = new Set((students || []).filter((s) => !s.is_left).map((s) => Number(s.user_id)));

    for (const item of items) {
        const user_id = Number(item?.user_id);
        const status = String(item?.status || "").toUpperCase();
        if (!user_id || !HW_STATUSES.includes(status)) {
            return res.status(400).json({ error: "Each item needs user_id and valid status" });
        }
        if (!activeIds.has(user_id)) {
            return res.status(400).json({ error: `User ${user_id} is not an active batch student` });
        }
        const comment = item.comment != null ? String(item.comment) : null;
        await upsertHwStatus({
            lecture_id: lecture.id,
            homework_id: homework.id,
            user_id,
            status,
            latest_comment: comment,
            updated_by: req.user?.id,
        });
        await addHwHistory({
            lecture_id: lecture.id,
            homework_id: homework.id,
            user_id,
            status,
            comment,
            created_by: req.user?.id,
        });
    }

    const statuses = await getHwStatusByLectureId({ lecture_id: lecture.id, homework_id: homework.id });
    return res.status(200).json({ homework, statuses });
});

// Legacy path: still accepted; requires homework_id in body or uses first homework
router.put("/batches/:batchId/lectures/:lectureId/homework-status", async (req, res) => {
    const lecture = await getLectureById({ id: req.params.lectureId });
    if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
        return res.status(400).json({ error: "Lecture Not Exist" });
    }
    if (!(await canManageHomework(req, lecture))) {
        return res.status(403).json({ error: "You Don't have authority to manage homework" });
    }

    const homeworks = await getHomeworksByLectureId({ lecture_id: lecture.id });
    const homework_id = req.body?.homework_id != null ? Number(req.body.homework_id) : homeworks?.[0]?.id;
    if (!homework_id) {
        return res.status(400).json({ error: "No homework item; create homework first" });
    }

    const items = Array.isArray(req.body?.items) ? req.body.items : [req.body];
    const students = await getUsersByBatchId({ batch_id: lecture.batch_id });
    const activeIds = new Set((students || []).filter((s) => !s.is_left).map((s) => Number(s.user_id)));

    for (const item of items) {
        const user_id = Number(item?.user_id);
        const status = String(item?.status || "").toUpperCase();
        if (!user_id || !HW_STATUSES.includes(status)) {
            return res.status(400).json({ error: "Each item needs user_id and valid status" });
        }
        if (!activeIds.has(user_id)) {
            return res.status(400).json({ error: `User ${user_id} is not an active batch student` });
        }
        const comment = item.comment != null ? String(item.comment) : null;
        await upsertHwStatus({
            lecture_id: lecture.id,
            homework_id,
            user_id,
            status,
            latest_comment: comment,
            updated_by: req.user?.id,
        });
        await addHwHistory({
            lecture_id: lecture.id,
            homework_id,
            user_id,
            status,
            comment,
            created_by: req.user?.id,
        });
    }

    return res.status(200).json(await buildLectureDetail(lecture, { includeAllHw: true }));
});

router.get("/batches/:batchId/lectures/:lectureId/punishments", async (req, res) => {
    const lecture = await getLectureById({ id: req.params.lectureId });
    if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
        return res.status(400).json({ error: "Lecture Not Exist" });
    }
    if (
        !(await canManagePunishment(req, lecture)) &&
        !hasRequiredAuthority(req.user?.authorities, AUTHORITIES.USE_PAGE_BATCH_SCHEDULE) &&
        !(await userControlsBatch(req, lecture.batch_id))
    ) {
        return res.status(403).json({ error: "You Don't have authority to view punishments" });
    }
    return res.status(200).json(await getPunishmentsByLectureId({ lecture_id: lecture.id }));
});

router.post("/batches/:batchId/lectures/:lectureId/punishments", async (req, res) => {
    const lecture = await getLectureById({ id: req.params.lectureId });
    if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
        return res.status(400).json({ error: "Lecture Not Exist" });
    }
    if (!(await canManagePunishment(req, lecture))) {
        return res.status(403).json({ error: "You Don't have authority to add punishments" });
    }

    const sharedDue = parseDueDate(
        req.body?.due_date != null ? req.body.due_date : req.body?.punishments?.[0]?.due_date,
    );
    if (sharedDue === undefined) {
        return res.status(400).json({ error: "due_date must be YYYY-MM-DD" });
    }

    const entries = Array.isArray(req.body?.punishments)
        ? req.body.punishments
        : [
              {
                  user_id: req.body.user_id,
                  work_text: req.body.work_text,
                  tentative_minutes: req.body.tentative_minutes,
                  due_date: req.body.due_date,
              },
          ];

    const students = await getUsersByBatchId({ batch_id: lecture.batch_id });
    const activeIds = new Set((students || []).filter((s) => !s.is_left).map((s) => Number(s.user_id)));
    const created = [];

    for (const entry of entries) {
        const user_id = Number(entry.user_id);
        const work_text = String(entry.work_text || "").trim();
        if (!user_id || !work_text) {
            return res.status(400).json({ error: "user_id and work_text are required" });
        }
        if (!activeIds.has(user_id)) {
            return res.status(400).json({ error: `User ${user_id} is not an active batch student` });
        }
        const entryDue = entry.due_date !== undefined ? parseDueDate(entry.due_date) : sharedDue;
        if (entryDue === undefined) {
            return res.status(400).json({ error: "due_date must be YYYY-MM-DD" });
        }
        const id = await addPunishment({
            lecture_id: lecture.id,
            user_id,
            work_text,
            tentative_minutes: entry.tentative_minutes != null ? Number(entry.tentative_minutes) : null,
            due_date: entryDue,
            created_by: req.user?.id,
        });
        if (id) created.push(await getPunishmentById({ id }));
    }

    return res.status(201).json(created);
});

router.patch("/batches/:batchId/lectures/:lectureId/punishments/:punishmentId", async (req, res) => {
    const lecture = await getLectureById({ id: req.params.lectureId });
    if (!lecture || Number(lecture.batch_id) !== Number(req.params.batchId)) {
        return res.status(400).json({ error: "Lecture Not Exist" });
    }
    if (!(await canManagePunishment(req, lecture))) {
        return res.status(403).json({ error: "You Don't have authority to update punishments" });
    }
    const existing = await getPunishmentById({ id: req.params.punishmentId });
    if (!existing || Number(existing.lecture_id) !== Number(lecture.id)) {
        return res.status(400).json({ error: "Punishment Not Exist" });
    }

    const status = req.body.status != null ? String(req.body.status).toUpperCase() : undefined;
    if (status && !HW_STATUSES.includes(status)) {
        return res.status(400).json({ error: "Invalid punishment status" });
    }

    let due_date = undefined;
    if (req.body.due_date !== undefined) {
        due_date = parseDueDate(req.body.due_date);
        if (due_date === undefined) {
            return res.status(400).json({ error: "due_date must be YYYY-MM-DD" });
        }
    }

    const ok = await updatePunishmentById({
        id: existing.id,
        work_text: req.body.work_text !== undefined ? String(req.body.work_text).trim() : undefined,
        tentative_minutes:
            req.body.tentative_minutes !== undefined
                ? req.body.tentative_minutes == null
                    ? null
                    : Number(req.body.tentative_minutes)
                : undefined,
        due_date,
        status,
        teacher_note:
            req.body.teacher_note !== undefined
                ? req.body.teacher_note == null
                    ? null
                    : String(req.body.teacher_note)
                : undefined,
        updated_by: req.user?.id,
    });
    if (!ok) return res.status(400).json({ error: "Failed To Update Punishment" });
    return res.status(200).json(await getPunishmentById({ id: existing.id }));
});

router.get("/mine", async (req, res) => {
    const hasPage = hasRequiredAuthority(req.user?.authorities, AUTHORITIES.USE_PAGE_BATCH_SCHEDULE);
    const hasDelivery = hasRequiredAuthority(req.user?.authorities, AUTHORITIES.MANAGE_BATCH_LECTURE_DELIVERY);
    if (!hasPage && !hasDelivery && !req.user?.id) {
        return res.status(403).json({ error: "You Don't have authority to view lectures" });
    }

    if (hasPage && req.query.all === "1") {
        // admin overview not supported without batch; teachers use teacher_id filter
    }

    const lectures = await getLecturesByTeacherId({
        teacher_id: req.user.id,
        from: req.query.from || null,
        to: req.query.to || null,
        date: req.query.date || null,
    });
    return res.status(200).json(lectures);
});

router.get("/punishments", async (req, res) => {
    const hasManage = hasRequiredAuthority(req.user?.authorities, AUTHORITIES.MANAGE_BATCH_LECTURE_PUNISHMENT);
    const hasPage = hasRequiredAuthority(req.user?.authorities, AUTHORITIES.USE_PAGE_BATCH_SCHEDULE);
    const isAdmin = canSeeAllScheduleBatches(req);
    const controlledIds =
        !isAdmin && hasPage && !hasManage
            ? await getControlledBatchIdsByUserId({ user_id: req.user.id })
            : [];
    const teacherOnly = !hasManage && !hasPage && !isAdmin;

    const parseOptionalId = (raw) => {
        if (raw == null || raw === "" || raw === "null" || raw === "undefined") return null;
        const n = Number(raw);
        return Number.isFinite(n) ? n : null;
    };
    const statusRaw = req.query.status != null ? String(req.query.status).trim().toUpperCase() : "";
    const status = ["PENDING", "DONE", "NOT_DONE"].includes(statusRaw) ? statusRaw : null;
    const batchFilter = parseOptionalId(req.query.batch_id);

    let rows;
    if (teacherOnly) {
        rows = await getPunishmentsFiltered({
            teacher_id: req.user.id,
            batch_id: batchFilter,
            status,
        });
        return res.status(200).json(rows.filter((row) => Number(row.teacher_id) === Number(req.user.id)));
    }

    if (isAdmin || hasManage) {
        rows = await getPunishmentsFiltered({
            teacher_id: parseOptionalId(req.query.teacher_id),
            batch_id: batchFilter,
            status,
        });
        return res.status(200).json(rows);
    }

    // Controller (page auth): only controlled batches
    if (!controlledIds.length) {
        return res.status(200).json([]);
    }
    if (batchFilter != null && !controlledIds.includes(batchFilter)) {
        return res.status(403).json({ error: "You Don't have access to this batch schedule" });
    }
    rows = await getPunishmentsFiltered({
        batch_id: batchFilter,
        batch_ids: batchFilter != null ? null : controlledIds,
        status,
    });
    return res.status(200).json(rows);
});

router.get("/batches/:batchId/students", async (req, res) => {
    const batch = await getBatchById({ id: req.params.batchId });
    if (!batch) return res.status(400).json({ error: "Batch Not Exist" });
    const canView =
        canSeeAllScheduleBatches(req) ||
        (await userControlsBatch(req, req.params.batchId)) ||
        hasRequiredAuthority(req.user?.authorities, AUTHORITIES.USE_PAGE_BATCH_SCHEDULE) ||
        hasRequiredAuthority(req.user?.authorities, AUTHORITIES.MANAGE_BATCH_LECTURE_HOMEWORK) ||
        hasRequiredAuthority(req.user?.authorities, AUTHORITIES.MANAGE_BATCH_LECTURE_PUNISHMENT) ||
        hasRequiredAuthority(req.user?.authorities, AUTHORITIES.MANAGE_BATCH_LECTURE_DELIVERY);
    if (!canView) {
        let teachesHere = false;
        if (req.query.lecture_id) {
            const lecture = await getLectureById({ id: req.query.lecture_id });
            teachesHere =
                lecture &&
                Number(lecture.batch_id) === Number(req.params.batchId) &&
                Number(lecture.teacher_id) === Number(req.user?.id);
        }
        if (!teachesHere) {
            const mine = await getLecturesByBatchId({ batch_id: req.params.batchId });
            teachesHere = (mine || []).some((row) => Number(row.teacher_id) === Number(req.user?.id));
        }
        if (!teachesHere) {
            return res.status(403).json({ error: "You Don't have authority to view students" });
        }
    }
    const users = await getUsersByBatchId({ batch_id: req.params.batchId });
    // Slim roster for marking UIs (avoid huge career/target payloads)
    const roster = (users || [])
        .filter((s) => !s.is_left)
        .map((s) => ({
            user_id: Number(s.user_id),
            full_name: s.full_name,
            email: s.email,
            roll_no: s.roll_no,
            is_left: !!s.is_left,
        }));
    return res.status(200).json(roster);
});

module.exports = router;
