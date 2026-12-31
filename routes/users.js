const libExpress = require("express");
const { logger } = require("sahas_utils");
const {
    getAllUsersBySearchAndFilters,
    getCountUsersBySearchAndFilters,
    getUserById,
    updateUserById,
    addUser,
    patchUserFullNameById,
    patchUserPhoneById,
    patchUserEmailById,
    addGuestUser,
    getUserByEmail,
    patchUserStreamSelectionTestAllowedById,
    patchUserEnrollmentProfileById,
} = require("../db/users");
const { getInquiriesByUserId } = require("../db/inquiries");
const { getNotificationsByUserId, markAllSeenByUserId } = require("../db/notifications");
const { validateRequestBody } = require("sahas_utils");
const { getEnrollmentsByUserId } = require("../db/enrollments");
const { getWalletTransactionsByUserId } = require("../db/wallet_transactions");
const { getUserRolesByUserId } = require("../db/user_roles");
const { getEnrollmentCoursesByUserId, getEnrollmentCoursesByEnrollmentId } = require("../db/enrollment_courses");
const { getDevicesByUserId } = require("../db/devices");
const { getCourseSubjectsByCourseId } = require("../db/course_subjects");

const { getTestAttainableChaptersBySubjectId } = require("../db/chapters");
const { addSelfTestAttempt, getSelfTestAttemptsByUserId, getSelfTestAttemptById } = require("../db/self_test_attempts");
const { getSubjectById } = require("../db/subjects");
const {
    listStudentBatchTests,
    getStudentBatchTestDetail,
    createStudentBatchTestSupplement,
} = require("../libs/student_batch_tests");
const { requestService } = require("sahas_utils");
const { getAllBranches } = require("../db/branches");
const { getAllCourses } = require("../db/courses");
const { getGlobalNotesByUserId } = require("../db/global_notes");
const { getCounselingNotesByUserId } = require("../db/counseling_notes");
const { getExamSeriesById } = require("../db/exam_series");
const { getExamsByExamSeriesId } = require("../db/exams");
const {
    getExamSeriesEnrollmentByUserIdAndExamSeriesId,
    getGivenExamSeriesByUserId,
} = require("../db/exam_series_enrollments");
const { getExamSubmissionsByUserIdAndExamSeriesId } = require("../db/exam_submissions");
const { getExamCandidaturesByUserIdAndExamSeriesId } = require("../db/exam_candidatures");
const { hasRequiredAuthority, normalizeIndianPhone, generateToken } = require("../utils");
const { recordActivity } = require("../libs/activities");
const { getUserActivitiesByUserIdBetween } = require("../db/user_activities");
const requires_authority = require("../middlewares/requires_authority");
const { AUTHORITIES } = require("../constants");
const { addUserHistory, getUserHistoryById, upsertUserHistory, upsertUserEnrollmentHistory } = require("../db/user_history");
const {
    getCareerInterestByUserId,
    upsertCareerInterestByUserId,
    getTargetResultsByUserId,
    getTargetResultById,
    addTargetResult,
    updateTargetResultById,
    deleteTargetResultById,
} = require("../db/user_career_goals");
const { getBatchesByUserId, getAssignableBatchesForUser, isUserInBatch, getUserBatchAttendanceByDateRange } = require("../db/batches");
const {
    getLecturesByBatchId,
    getLectureById,
    getHomeworksByLectureId,
    getHomeworkById,
    getHwStatusByLectureId,
    getHwStatusByLectureAndUser,
    getHwHistoryByLectureAndUser,
    addHwHistory,
    updateHwStudentSubmission,
    getPunishmentsByLectureId,
    getPunishmentsFiltered,
    getPunishmentById,
    updatePunishmentById,
} = require("../db/batch_lectures");
const {
    getLatestStreamSelectionTestByUserId,
    getStreamSelectionTestsByUserId,
    getStreamSelectionTestAnswersByStreamSelectionTestId,
} = require("../db/stream_selection_tests");

const parseGuestUser = require("../middlewares/parse_guest_user");
const { addInactiveToken } = require("../db/authentication_tokens");
const { getConfigByKey } = require("../db/configs");
const libValidator = require("validator");

const router = libExpress.Router();

//tested
router.get("/", requires_authority(AUTHORITIES.READ_USER), async (req, res) => {
    const { search, offSet, limit, ...appliedFilters } = req.query;
    logger.info(`Searching Users - search : ${search} | filters : ${JSON.stringify(appliedFilters)} | offSet : ${offSet} | limit : ${limit}`);

    //get All Users
    const users = {
        recordsCount: await getCountUsersBySearchAndFilters(search, appliedFilters),
        dataSet: await getAllUsersBySearchAndFilters(search, appliedFilters, offSet, limit),
    };

    res.status(200).json(users);
});

//tested
router.get("/download", async (req, res) => {
    const { search, ...appliedFilters } = req.query;
    logger.info(`Searching Users - search : ${search} | filters : ${JSON.stringify(appliedFilters)} `);

    const users = await getAllUsersBySearchAndFilters(search, appliedFilters);

    const branchSelector = {};
    const courseSelector = {};

    const branches = await getAllBranches();
    const courses = await getAllCourses();

    for (const branch of branches) branchSelector[branch?.id] = branch?.title;
    for (const course of courses) courseSelector[course?.id] = course?.title;

    for (const user of users) {
        if (!!user?.branch_id) {
            user.branch = branchSelector[user?.branch_id];
        }
    }

    await requestService({
        requestServiceName: process.env.SERVICE_MEDIA,
        onRequestStart: () => logger.info("Generating Users"),
        requestPath: "templated/sheet",
        requestMethod: "POST",
        requestPostBody: {
            template: "users",
            injects: users,
        },
        onResponseReceieved: (generatedUsers, responseCode) => {
            if (generatedUsers?.cdn_url && responseCode === 201) logger.success(`Users Sheet Generated !`);
            else logger.error(`Failed To Generate Users - Media Responded With ${JSON.stringify(generatedUsers)} - ${responseCode}`);
            return res.status(responseCode).json(generatedUsers);
        },
    });
});

router.get("/:userId/exam-series", async (req, res) => {
    if (!req.params.userId) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    if (!req.user?.id) {
        return res.status(401).json({ error: "Authentication Required" });
    }

    const userId = Number(req.params.userId);
    const isSelf = req.user.id === userId;
    if (!isSelf && !hasRequiredAuthority(req.user.authorities, AUTHORITIES.READ_USER)) {
        return res.status(403).json({ error: `You Don't have authority ${AUTHORITIES.READ_USER} to perform this operation` });
    }

    const user = await getUserById({ id: userId });
    if (!user) {
        return res.status(400).json({ error: "User Not Exist" });
    }

    return res.status(200).json(await getGivenExamSeriesByUserId({ user_id: userId }));
});

function isCalendarDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

router.get("/:id/activities", async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    if (!req.user?.id) {
        return res.status(401).json({ error: "Authentication Required" });
    }

    const userId = Number(req.params.id);
    const isSelf = req.user.id === userId;
    if (!isSelf && !hasRequiredAuthority(req.user.authorities, AUTHORITIES.READ_USER)) {
        return res.status(403).json({ error: `You Don't have authority ${AUTHORITIES.READ_USER} to perform this operation` });
    }

    const date = String(req.query.date || "").trim();
    if (!isCalendarDate(date)) {
        return res.status(400).json({ error: "Missing or Invalid Date" });
    }

    const user = await getUserById({ id: userId });
    if (!user) {
        return res.status(400).json({ error: "User Not Exist" });
    }

    return res.status(200).json(
        await getUserActivitiesByUserIdBetween({
            user_id: userId,
            day_start: `${date} 00:00:00`,
            day_end: `${date} 23:59:59`,
        }),
    );
});

router.get("/:userId/exam-series/:examSeriesId/submissions", async (req, res) => {
    if (!req.params.userId) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    if (!req.params.examSeriesId) {
        return res.status(400).json({ error: "Missing Exam Series Id" });
    }

    if (!req.user?.id) {
        return res.status(401).json({ error: "Authentication Required" });
    }

    const userId = Number(req.params.userId);
    const examSeriesId = Number(req.params.examSeriesId);

    const isSelf = req.user.id === userId;
    if (!isSelf && !hasRequiredAuthority(req.user.authorities, AUTHORITIES.READ_USER)) {
        return res.status(403).json({ error: `You Don't have authority ${AUTHORITIES.READ_USER} to perform this operation` });
    }

    const user = await getUserById({ id: userId });
    if (!user) {
        return res.status(400).json({ error: "User Not Exist" });
    }

    const examSeries = await getExamSeriesById({ id: examSeriesId });
    if (!examSeries) {
        return res.status(400).json({ error: "Exam Series Not Exist" });
    }

    const enrollment = await getExamSeriesEnrollmentByUserIdAndExamSeriesId({
        user_id: userId,
        exam_series_id: examSeriesId,
    });

    if (!enrollment) {
        return res.status(400).json({ error: "User Has Not Enrolled" });
    }

    const exams = await getExamsByExamSeriesId({ exam_series_id: examSeriesId });
    const submissions = await getExamSubmissionsByUserIdAndExamSeriesId({
        user_id: userId,
        exam_series_id: examSeriesId,
    });
    const candidatures = await getExamCandidaturesByUserIdAndExamSeriesId({
        user_id: userId,
        exam_series_id: examSeriesId,
    });

    const submissionsByExamId = submissions.reduce((map, submission) => {
        if (!map.has(submission.exam_id)) {
            map.set(submission.exam_id, []);
        }
        map.get(submission.exam_id).push(submission);
        return map;
    }, new Map());

    const interruptionsByExamId = candidatures.reduce((map, candidature) => {
        map.set(Number(candidature.exam_id), Number(candidature.interruptions) || 0);
        return map;
    }, new Map());

    res.status(200).json({
        exam_series_id: examSeriesId,
        user_id: userId,
        exams: exams.map((exam) => ({
            ...exam,
            interruptions: interruptionsByExamId.get(Number(exam.id)) ?? 0,
            submissions: submissionsByExamId.get(exam.id) ?? [],
        })),
    });
});

//tested
router.get("/stream-selection-test-results/latest", parseGuestUser, async (req, res) => {
    const streamSelectionTest = await getLatestStreamSelectionTestByUserId({ user_id: req?.user?.id });
    if (!!streamSelectionTest) {

        streamSelectionTest.answers = await getStreamSelectionTestAnswersByStreamSelectionTestId({ stream_selection_test_id: streamSelectionTest?.id });
        streamSelectionTest.result = JSON.parse(streamSelectionTest.result);
        return res.status(200).json(streamSelectionTest);
    }

    return res.status(400).json({ error: "No Stream Selection Test Given" });
});

//tested
router.get("/:id/stream-selection-test-results", async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    const streamSelectionTests = await getStreamSelectionTestsByUserId({ user_id: req.params.id });

    for (const streamSelectionTest of streamSelectionTests) {
        streamSelectionTest.answers = await getStreamSelectionTestAnswersByStreamSelectionTestId({ stream_selection_test_id: streamSelectionTest?.id });
    }
    res.status(200).json(streamSelectionTests);
});

//tested
router.get("/stream-selection-test-results", async (req, res) => {
    const streamSelectionTests = await getStreamSelectionTestsByUserId({ user_id: req?.user?.id });

    for (const streamSelectionTest of streamSelectionTests) {
        streamSelectionTest.answers = await getStreamSelectionTestAnswersByStreamSelectionTestId({ stream_selection_test_id: streamSelectionTest?.id });
    }
    res.status(200).json(streamSelectionTests);
});

// DISABLED: enrollment profile popup feature — handlers kept for later re-enable.
// router.get("/enrollment-profile", ...)
// router.patch("/enrollment-profile", ...)
/*
router.get("/enrollment-profile", requires_authority(AUTHORITIES.UPDATE_USER), async (req, res) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Authentication Required" });
    }

    const user = await getUserById({ id: req.user.id });
    if (!user) {
        return res.status(400).json({ error: "User Not Exist" });
    }

    user.history = await getUserHistoryById({ user_id: user.id });
    return res.status(200).json(user);
});

router.patch("/enrollment-profile", requires_authority(AUTHORITIES.UPDATE_USER), async (req, res) => {
    if (!req.user?.id) {
        return res.status(401).json({ error: "Authentication Required" });
    }

    const currentUser = await getUserById({ id: req.user.id });
    if (!currentUser) {
        return res.status(400).json({ error: "User Not Exist" });
    }

    const currentHistory = (await getUserHistoryById({ user_id: currentUser.id })) || {};
    let address = currentUser.address;
    let guardian_phone = currentUser.guardian_phone;
    let guardian_email = currentUser.guardian_email;
    let dob = currentUser.dob;
    let institute = currentHistory.institute || null;
    let course = currentHistory.course || null;
    let updateUserProfile = false;
    let updateUserHistory = false;

    if (req.body.address !== undefined) {
        address = String(req.body.address || "").trim();
        if (!address) {
            return res.status(400).json({ error: "Address is required" });
        }
        updateUserProfile = true;
    }

    if (req.body.guardian_phone !== undefined) {
        const { phone, error: phoneError } = normalizeIndianPhone(req.body.guardian_phone);
        if (phoneError) {
            return res.status(400).json({ error: phoneError });
        }
        guardian_phone = phone;
        updateUserProfile = true;
    }

    if (req.body.guardian_email !== undefined) {
        guardian_email = String(req.body.guardian_email || "")
            .trim()
            .toLowerCase();
        if (!guardian_email || !libValidator.isEmail(guardian_email)) {
            return res.status(400).json({ error: "Missing or Invalid Guardian Email" });
        }
        if (guardian_email.length > 48) {
            return res.status(400).json({ error: "Guardian Email is too long" });
        }
        updateUserProfile = true;
    }

    if (req.body.dob !== undefined) {
        dob = String(req.body.dob || "").trim();
        if (!dob || dob === "--") {
            return res.status(400).json({ error: "Date of Birth is required" });
        }
        updateUserProfile = true;
    }

    if (req.body.institute !== undefined) {
        institute = String(req.body.institute || "").trim();
        if (!institute) {
            return res.status(400).json({ error: "Last School is required" });
        }
        updateUserHistory = true;
    }

    if (req.body.course !== undefined) {
        course = String(req.body.course || "").trim();
        if (!course) {
            return res.status(400).json({ error: "Last Coaching Class is required" });
        }
        updateUserHistory = true;
    }

    if (!updateUserProfile && !updateUserHistory) {
        return res.status(400).json({ error: "Nothing To Update" });
    }

    if (updateUserProfile) {
        await patchUserEnrollmentProfileById({
            id: req.user.id,
            address,
            guardian_phone,
            guardian_email,
            dob,
        });
    }

    if (updateUserHistory) {
        await upsertUserEnrollmentHistory({
            user_id: req.user.id,
            institute,
            course,
        });
    }

    await recordActivity({ user_id: req.user.id, key: "UPDATE_ENROLLMENT_PROFILE" });

    const user = await getUserById({ id: req.user.id });
    user.history = await getUserHistoryById({ user_id: user.id });
    return res.status(200).json(user);
});
*/

//tested
router.get("/:id", requires_authority(AUTHORITIES.READ_USER), async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    const user = await getUserById({ ...req.params });
    user.history = await getUserHistoryById({ user_id: user.id });

    return res.status(200).json(user);
});

//tested
router.get("/:id/courses", requires_authority(AUTHORITIES.READ_USER_ENROLLMENT_COURSES), async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    return res.status(200).json(
        await getEnrollmentCoursesByUserId({
            user_id: req.params.id,
            include_inactive: hasRequiredAuthority(req.user?.authorities, AUTHORITIES.READ_HIDDEN_COURSE),
        }),
    );
});

//tested
router.get("/:id/chapters-test-catalogue", requires_authority(AUTHORITIES.READ_USER_CHAPTERS_TEST_CATALOGUE), async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    const courses = await getEnrollmentCoursesByUserId({
        user_id: req.params.id,
        include_inactive: hasRequiredAuthority(req.user?.authorities, AUTHORITIES.READ_HIDDEN_COURSE),
    });

    for (const course of courses) {
        course.subjects = await getCourseSubjectsByCourseId({
            course_id: course?.id,
            include_inactive: hasRequiredAuthority(req.user?.authorities, AUTHORITIES.READ_HIDDEN_SUBJECT),
        });

        for (const subject of course.subjects) {
            subject.chapters = await getTestAttainableChaptersBySubjectId({
                subject_id: subject.subject_id,
                include_inactive: hasRequiredAuthority(req.user?.authorities, AUTHORITIES.READ_HIDDEN_CHAPTER),
            });
        }
    }

    return res.status(200).json(courses);
});

function assertSelfOrReadUser(req, res, userId) {
    if (!req.user?.id) {
        res.status(401).json({ error: "Authentication Required" });
        return false;
    }
    const isSelf = Number(req.user.id) === Number(userId);
    if (!isSelf && !hasRequiredAuthority(req.user.authorities, AUTHORITIES.READ_USER)) {
        res.status(403).json({ error: `You Don't have authority ${AUTHORITIES.READ_USER} to perform this operation` });
        return false;
    }
    return true;
}

function parseChapterList(value) {
    if (Array.isArray(value)) {
        return value.map((item) => String(item)).filter(Boolean);
    }
    if (typeof value === "string" && value.trim()) {
        try {
            const parsed = JSON.parse(value);
            if (Array.isArray(parsed)) {
                return parsed.map((item) => String(item)).filter(Boolean);
            }
        } catch (_error) {
            return value
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean);
        }
    }
    return [];
}

router.get("/:id/self-test-attempts", async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }
    if (!assertSelfOrReadUser(req, res, req.params.id)) {
        return;
    }

    const subject_id = req.query.subject_id != null && req.query.subject_id !== "" ? Number(req.query.subject_id) : null;
    const attempts = await getSelfTestAttemptsByUserId({
        user_id: Number(req.params.id),
        subject_id: Number.isFinite(subject_id) ? subject_id : null,
    });

    return res.status(200).json(
        (attempts || []).map((row) => ({
            ...row,
            chapter_ids: parseChapterList(row.chapter_ids),
            chapter_titles: parseChapterList(row.chapter_titles),
        })),
    );
});

router.get("/:id/self-test-attempts/:attemptId", async (req, res) => {
    if (!req.params.id || !req.params.attemptId) {
        return res.status(400).json({ error: "Missing User Id Or Attempt Id" });
    }
    if (!assertSelfOrReadUser(req, res, req.params.id)) {
        return;
    }

    const attempt = await getSelfTestAttemptById({ id: Number(req.params.attemptId), user_id: Number(req.params.id) });
    if (!attempt) {
        return res.status(404).json({ error: "Attempt Not Found" });
    }

    return res.status(200).json({
        ...attempt,
        chapter_ids: parseChapterList(attempt.chapter_ids),
        chapter_titles: parseChapterList(attempt.chapter_titles),
    });
});

router.post("/:id/self-test-attempts", async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }
    if (!req.user?.id) {
        return res.status(401).json({ error: "Authentication Required" });
    }
    if (Number(req.user.id) !== Number(req.params.id)) {
        return res.status(403).json({ error: "You Can Only Save Your Own Self Test Attempts" });
    }

    const subject_id = Number(req.body?.subject_id);
    if (!Number.isFinite(subject_id) || subject_id <= 0) {
        return res.status(400).json({ error: "Missing Or Invalid Subject Id" });
    }

    const subject = await getSubjectById({ id: subject_id });
    if (!subject) {
        return res.status(400).json({ error: "Subject Not Exist" });
    }

    const chapter_ids = parseChapterList(req.body?.chapter_ids);
    const chapter_titles = parseChapterList(req.body?.chapter_titles);
    const total_questions = Math.max(0, Number(req.body?.total_questions) || 0);
    const correct_answers = Math.max(0, Number(req.body?.correct_answers) || 0);
    const incorrect_answers = Math.max(0, Number(req.body?.incorrect_answers) || 0);
    const skipped = Math.max(0, Number(req.body?.skipped) || 0);
    let score_percent = Number(req.body?.score_percent);
    if (!Number.isFinite(score_percent)) {
        score_percent = total_questions ? Math.round((correct_answers / total_questions) * 100) : 0;
    }
    score_percent = Math.min(100, Math.max(0, Math.round(score_percent)));

    const id = await addSelfTestAttempt({
        user_id: Number(req.params.id),
        subject_id,
        subject_title: subject.title || req.body?.subject_title || null,
        chapter_ids: JSON.stringify(chapter_ids),
        chapter_titles: JSON.stringify(chapter_titles),
        total_questions,
        correct_answers,
        incorrect_answers,
        skipped,
        score_percent,
    });

    if (!id) {
        return res.status(400).json({ error: "Failed To Save Self Test Attempt" });
    }

    const attempt = await getSelfTestAttemptById({ id, user_id: Number(req.params.id) });
    return res.status(201).json({
        ...attempt,
        chapter_ids: parseChapterList(attempt.chapter_ids),
        chapter_titles: parseChapterList(attempt.chapter_titles),
    });
});

// Get all notes for a specific user
router.get("/:id/global-notes", requires_authority(AUTHORITIES.READ_GLOBAL_NOTE), async (req, res) => {
    const { id } = req.params;
    if (!id) {
        return res.status(400).json({ error: "Missing User Id" });
    }
    const notes = await getGlobalNotesByUserId({ user_id: id });
    res.status(200).json(notes);
});

router.get("/:id/batches", requires_authority(AUTHORITIES.READ_USER), async (req, res) => {
    const { id } = req.params;
    if (!id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    const user = await getUserById({ id });
    if (!user) {
        return res.status(400).json({ error: "User Not Exist" });
    }

    res.status(200).json(await getBatchesByUserId({ user_id: id }));
});

// Batch exams for a user (own tests/results only) — same pattern as chapters-test-catalogue / self-test-attempts
router.get("/:id/batch-tests", async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }
    if (!assertSelfOrReadUser(req, res, req.params.id)) {
        return;
    }
    return res.status(200).json(await listStudentBatchTests({ user_id: Number(req.params.id), filter: req.query.filter }));
});

router.get("/:id/batch-tests/:testId", async (req, res) => {
    if (!req.params.id || !req.params.testId) {
        return res.status(400).json({ error: "Missing User Id Or Test Id" });
    }
    if (!assertSelfOrReadUser(req, res, req.params.id)) {
        return;
    }
    const testId = Number(req.params.testId);
    if (!Number.isFinite(testId)) {
        return res.status(400).json({ error: "Invalid Test Id" });
    }
    const detail = await getStudentBatchTestDetail({ user_id: Number(req.params.id), test_id: testId });
    if (!detail) {
        return res.status(404).json({ error: "Test Not Found" });
    }
    return res.status(200).json(detail);
});

router.post("/:id/batch-tests/:testId/supplement", async (req, res) => {
    if (!req.params.id || !req.params.testId) {
        return res.status(400).json({ error: "Missing User Id Or Test Id" });
    }
    if (!req.user?.id) {
        return res.status(401).json({ error: "Authentication Required" });
    }
    if (Number(req.user.id) !== Number(req.params.id)) {
        return res.status(403).json({ error: "You Can Only Upload Your Own Supplement" });
    }
    const testId = Number(req.params.testId);
    if (!Number.isFinite(testId)) {
        return res.status(400).json({ error: "Invalid Test Id" });
    }
    const file_url = typeof req.body?.file_url === "string" ? req.body.file_url.trim() : "";
    const result = await createStudentBatchTestSupplement({
        user_id: Number(req.params.id),
        test_id: testId,
        file_url,
    });
    if (result.error) {
        return res.status(result.status).json({ error: result.error });
    }
    return res.status(result.status).json(result.data);
});

router.get("/:id/batches/:batchId/attendance", async (req, res) => {
    const { id, batchId } = req.params;
    if (!id || !batchId) {
        return res.status(400).json({ error: "Missing User Id Or Batch Id" });
    }
    if (!assertSelfOrReadUser(req, res, id)) {
        return;
    }

    const user = await getUserById({ id });
    if (!user) {
        return res.status(400).json({ error: "User Not Exist" });
    }

    const inBatch = await isUserInBatch({ batch_id: batchId, user_id: id });
    if (!inBatch) {
        return res.status(400).json({ error: "User Not In Batch" });
    }

    const start_date = typeof req.query.start_date === "string" ? req.query.start_date.trim() : "";
    const end_date = typeof req.query.end_date === "string" ? req.query.end_date.trim() : "";
    if (!start_date || !end_date) {
        return res.status(400).json({ error: "Missing Start Date Or End Date" });
    }

    const records = await getUserBatchAttendanceByDateRange({
        user_id: id,
        batch_id: batchId,
        start_date,
        end_date,
    });

    return res.status(200).json({
        user_id: Number(id),
        batch_id: Number(batchId),
        start_date,
        end_date,
        records,
    });
});

router.get("/:id/my-batch/batches", async (req, res) => {
    if (!assertSelfOrReadUser(req, res, req.params.id)) return;
    return res.status(200).json(await getBatchesByUserId({ user_id: req.params.id }));
});

router.get("/:id/my-batch/batches/:batchId/lectures", async (req, res) => {
    if (!assertSelfOrReadUser(req, res, req.params.id)) return;
    const inBatch = await isUserInBatch({ batch_id: req.params.batchId, user_id: req.params.id });
    if (!inBatch) return res.status(403).json({ error: "User Not In Batch" });
    const lectures = await getLecturesByBatchId({
        batch_id: req.params.batchId,
        from: req.query.from || null,
        to: req.query.to || null,
    });
    const userId = Number(req.params.id);
    const enriched = await Promise.all(
        (lectures || []).map(async (lecture) => {
            const homeworks = await getHomeworksByLectureId({ lecture_id: lecture.id });
            const homework_count = (homeworks || []).length;
            const has_homework =
                homework_count > 0 || !!(lecture.homework_given && String(lecture.homework_given).trim());
            const punishments = (await getPunishmentsByLectureId({ lecture_id: lecture.id })).filter(
                (row) => Number(row.user_id) === userId,
            );
            return {
                ...lecture,
                homework_count,
                has_homework,
                my_punishment_count: punishments.length,
                has_my_punishment: punishments.length > 0,
            };
        }),
    );
    return res.status(200).json(enriched);
});

router.get("/:id/my-batch/lectures/:lectureId", async (req, res) => {
    if (!assertSelfOrReadUser(req, res, req.params.id)) return;
    const lecture = await getLectureById({ id: req.params.lectureId });
    if (!lecture) return res.status(404).json({ error: "Lecture Not Found" });
    const inBatch = await isUserInBatch({ batch_id: lecture.batch_id, user_id: req.params.id });
    if (!inBatch) return res.status(403).json({ error: "User Not In Batch" });

    const homeworks = await getHomeworksByLectureId({ lecture_id: lecture.id });
    const allStatuses = await getHwStatusByLectureId({ lecture_id: lecture.id });
    const my_homeworks = (homeworks || []).map((hw) => {
        const statusRow = (allStatuses || []).find(
            (row) => Number(row.homework_id) === Number(hw.id) && Number(row.user_id) === Number(req.params.id),
        );
        return { ...hw, my_status: statusRow || null };
    });
    const my_homework =
        my_homeworks[0]?.my_status ||
        (await getHwStatusByLectureAndUser({
            lecture_id: lecture.id,
            user_id: req.params.id,
        }));
    const my_homework_history = await getHwHistoryByLectureAndUser({
        lecture_id: lecture.id,
        user_id: req.params.id,
    });
    const my_punishments = (await getPunishmentsByLectureId({ lecture_id: lecture.id })).filter(
        (row) => Number(row.user_id) === Number(req.params.id),
    );

    return res.status(200).json({
        ...lecture,
        homeworks,
        my_homeworks,
        my_homework,
        my_homework_history,
        my_punishments,
    });
});

router.get("/:id/my-batch/batches/:batchId/punishments", async (req, res) => {
    if (!assertSelfOrReadUser(req, res, req.params.id)) return;
    const inBatch = await isUserInBatch({ batch_id: req.params.batchId, user_id: req.params.id });
    if (!inBatch) return res.status(403).json({ error: "User Not In Batch" });
    const rows = await getPunishmentsFiltered({
        batch_id: Number(req.params.batchId),
        user_id: Number(req.params.id),
    });
    return res.status(200).json(rows);
});

router.get("/:id/my-batch/punishments", async (req, res) => {
    if (!assertSelfOrReadUser(req, res, req.params.id)) return;
    const rows = await getPunishmentsFiltered({ user_id: Number(req.params.id) });
    return res.status(200).json(rows);
});

router.patch("/:id/my-batch/homeworks/:homeworkId", async (req, res) => {
    if (!assertSelfOrReadUser(req, res, req.params.id)) return;
    if (Number(req.user.id) !== Number(req.params.id)) {
        return res.status(403).json({ error: "You Can Only Update Your Own Homework" });
    }
    const homework = await getHomeworkById({ id: req.params.homeworkId });
    if (!homework) return res.status(404).json({ error: "Homework Not Found" });
    const lecture = await getLectureById({ id: homework.lecture_id });
    if (!lecture) return res.status(404).json({ error: "Lecture Not Found" });
    const inBatch = await isUserInBatch({ batch_id: lecture.batch_id, user_id: req.params.id });
    if (!inBatch) return res.status(403).json({ error: "User Not In Batch" });

    let statusRow = await getHwStatusByLectureAndUser({
        lecture_id: lecture.id,
        user_id: req.params.id,
        homework_id: homework.id,
    });
    if (!statusRow) {
        return res.status(404).json({ error: "Homework Not Assigned To You" });
    }

    const attachment_url =
        req.body.attachment_url !== undefined ? req.body.attachment_url : undefined;
    const student_comment =
        req.body.student_comment !== undefined ? req.body.student_comment : undefined;
    if (attachment_url === undefined && student_comment === undefined) {
        return res.status(400).json({ error: "attachment_url or student_comment required" });
    }

    const ok = await updateHwStudentSubmission({
        homework_id: homework.id,
        user_id: req.params.id,
        attachment_url,
        student_comment,
        updated_by: req.user?.id,
    });
    if (!ok) return res.status(400).json({ error: "Failed To Update Homework" });

    await addHwHistory({
        lecture_id: lecture.id,
        homework_id: homework.id,
        user_id: req.params.id,
        status: statusRow.status || "PENDING",
        comment:
            attachment_url !== undefined
                ? "PDF uploaded"
                : student_comment != null
                  ? String(student_comment).slice(0, 200)
                  : "Homework updated",
        created_by: req.user?.id,
    });

    statusRow = await getHwStatusByLectureAndUser({
        lecture_id: lecture.id,
        user_id: req.params.id,
        homework_id: homework.id,
    });
    return res.status(200).json({ ...homework, my_status: statusRow });
});

router.patch("/:id/my-batch/punishments/:punishmentId", async (req, res) => {
    if (!assertSelfOrReadUser(req, res, req.params.id)) return;
    if (Number(req.user.id) !== Number(req.params.id)) {
        return res.status(403).json({ error: "You Can Only Update Your Own Punishment" });
    }
    const existing = await getPunishmentById({ id: req.params.punishmentId });
    if (!existing || Number(existing.user_id) !== Number(req.params.id)) {
        return res.status(404).json({ error: "Punishment Not Found" });
    }
    const ok = await updatePunishmentById({
        id: existing.id,
        student_comment: req.body.student_comment !== undefined ? req.body.student_comment : undefined,
        attachment_url: req.body.attachment_url !== undefined ? req.body.attachment_url : undefined,
        updated_by: req.user?.id,
    });
    if (!ok) return res.status(400).json({ error: "Failed To Update Punishment" });
    return res.status(200).json(await getPunishmentById({ id: existing.id }));
});

router.get("/:id/assignable-batches", requires_authority(AUTHORITIES.ASSIGN_BATCH_STUDENT), async (req, res) => {
    const { id } = req.params;
    if (!id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    const user = await getUserById({ id });
    if (!user) {
        return res.status(400).json({ error: "User Not Exist" });
    }

    res.status(200).json(await getAssignableBatchesForUser({ user_id: id }));
});

// Get all counseling notes for a specific user
router.get("/:id/counseling-notes", requires_authority(AUTHORITIES.READ_COUNSELING_NOTE), async (req, res) => {
    const { id } = req.params;
    if (!id) {
        return res.status(400).json({ error: "Missing User Id" });
    }
    const notes = await getCounselingNotesByUserId({ user_id: id });
    res.status(200).json(notes);
});

router.get("/:id/career-goals", requires_authority(AUTHORITIES.READ_USER), async (req, res) => {
    const { id } = req.params;
    if (!id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    const [career_interest, target_results] = await Promise.all([
        getCareerInterestByUserId({ user_id: id }),
        getTargetResultsByUserId({ user_id: id }),
    ]);

    return res.status(200).json({ career_interest, target_results });
});

router.put("/:id/career-interest", requires_authority(AUTHORITIES.UPDATE_USER), async (req, res) => {
    const { id } = req.params;
    if (!id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    try {
        const career_interest = await upsertCareerInterestByUserId({
            user_id: id,
            preference_1: req.body?.preference_1 ?? null,
            preference_2: req.body?.preference_2 ?? null,
            preference_3: req.body?.preference_3 ?? null,
        });
        return res.status(200).json(career_interest);
    } catch (error) {
        return res.status(400).json({ error: error?.sqlMessage || error?.message || "Failed To Update Career Interest" });
    }
});

router.post("/:id/target-results", requires_authority(AUTHORITIES.UPDATE_USER), async (req, res) => {
    const { id } = req.params;
    if (!id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    const requiredBodyFields = ["course_id", "target_percentage"];
    const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);

    if (!isRequestBodyValid) {
        return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
    }

    const targetPercentage = Number(validatedRequestBody.target_percentage);
    if (!Number.isFinite(targetPercentage) || targetPercentage < 0 || targetPercentage > 100) {
        return res.status(400).json({ error: "Target percentage must be between 0 and 100" });
    }

    try {
        const targetResult = await addTargetResult({
            user_id: id,
            course_id: validatedRequestBody.course_id,
            target_percentage: targetPercentage,
            created_by: req.user?.id ?? null,
        });
        return res.status(201).json(targetResult);
    } catch (error) {
        if (error?.code === "ER_DUP_ENTRY") {
            return res.status(400).json({ error: "Target result already exists for this course" });
        }
        return res.status(400).json({ error: error?.sqlMessage || error?.message || "Failed To Add Target Result" });
    }
});

router.put("/:id/target-results/:resultId", requires_authority(AUTHORITIES.UPDATE_USER), async (req, res) => {
    const { id, resultId } = req.params;
    if (!id || !resultId) {
        return res.status(400).json({ error: "Missing User Id Or Target Result Id" });
    }

    const existing = await getTargetResultById({ id: resultId });
    if (!existing || Number(existing.user_id) !== Number(id)) {
        return res.status(404).json({ error: "Target Result Not Found" });
    }

    const requiredBodyFields = ["course_id", "target_percentage"];
    const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);

    if (!isRequestBodyValid) {
        return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
    }

    const targetPercentage = Number(validatedRequestBody.target_percentage);
    if (!Number.isFinite(targetPercentage) || targetPercentage < 0 || targetPercentage > 100) {
        return res.status(400).json({ error: "Target percentage must be between 0 and 100" });
    }

    try {
        const targetResult = await updateTargetResultById({
            id: resultId,
            course_id: validatedRequestBody.course_id,
            target_percentage: targetPercentage,
        });
        return res.status(200).json(targetResult);
    } catch (error) {
        if (error?.code === "ER_DUP_ENTRY") {
            return res.status(400).json({ error: "Target result already exists for this course" });
        }
        return res.status(400).json({ error: error?.sqlMessage || error?.message || "Failed To Update Target Result" });
    }
});

router.delete("/:id/target-results/:resultId", requires_authority(AUTHORITIES.UPDATE_USER), async (req, res) => {
    const { id, resultId } = req.params;
    if (!id || !resultId) {
        return res.status(400).json({ error: "Missing User Id Or Target Result Id" });
    }

    const existing = await getTargetResultById({ id: resultId });
    if (!existing || Number(existing.user_id) !== Number(id)) {
        return res.status(404).json({ error: "Target Result Not Found" });
    }

    try {
        await deleteTargetResultById({ id: resultId });
        return res.sendStatus(204);
    } catch (error) {
        return res.status(400).json({ error: error?.sqlMessage || error?.message || "Failed To Delete Target Result" });
    }
});

//tested
router.put("/", requires_authority(AUTHORITIES.UPDATE_USER), async (req, res) => {
    const requiredBodyFields = ["id", "email", "full_name", "phone", "address", "active"];

    const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);

    if (isRequestBodyValid) {
        await updateUserById({
            id: validatedRequestBody.id,
            email: validatedRequestBody.email,
            full_name: validatedRequestBody.full_name,
            phone: validatedRequestBody.phone,
            address: validatedRequestBody.address,
            active: validatedRequestBody.active,
            guardian_phone: req.body.guardian_phone,
            guardian_email: req.body.guardian_email,
            dob: req.body.dob,
            image: req.body.image,
            branch_id: req.body.branch_id,
            stream_selection_test_allowed: req.body.stream_selection_test_allowed,
        });
        if (validatedRequestBody.history) {
            await upsertUserHistory({ user_id: validatedRequestBody.id, ...validatedRequestBody.history });
        }

        if (req.body.stream_selection_test_allowed === true || req.body.stream_selection_test_allowed === 1) {
            const { createNotification } = require("../libs/notifications");
            await createNotification({
                user_id: validatedRequestBody.id,
                title: "Psychometric test access granted",
                description: "You can now take the stream selection test.",
                created_by: req.user.id,
            });
        }

        const user = await getUserById({ id: validatedRequestBody.id });
        user.history = await getUserHistoryById({ user_id: user.id });
        await recordActivity({ user_id: user.id, key: "UPDATE_PROFILE" });

        res.status(200).json(user);
    } else {
        res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
    }
});

//tested
router.patch(
    "/name",
    requires_authority(AUTHORITIES.UPDATE_USER),
    async (req, res, next) => {
        const requiredBodyFields = ["id", "full_name"];
        const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);
        if (!isRequestBodyValid) {
            return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
        }
        req.body = validatedRequestBody;
        next();
    },
    async (req, res) => {
        await patchUserFullNameById({ ...req.body });
        await recordActivity({ user_id: req.body.id, key: "UPDATE_NAME", values: { name: req.body.full_name } });
        res.status(200).json(await getUserById({ id: req.body.id }));
    },
);

//tested
router.patch(
    "/phone",
    requires_authority(AUTHORITIES.UPDATE_USER),
    async (req, res, next) => {
        const requiredBodyFields = ["id", "phone"];
        const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);
        if (!isRequestBodyValid) {
            return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
        }
        const { phone, error } = normalizeIndianPhone(validatedRequestBody.phone);
        if (error) {
            return res.status(400).json({ error });
        }
        req.body = { id: validatedRequestBody.id, phone };
        next();
    },
    async (req, res) => {
        try {
            await patchUserPhoneById({ ...req.body });
            await recordActivity({ user_id: req.body.id, key: "UPDATE_PHONE", values: { phone: req.body.phone } });
            res.status(200).json(await getUserById({ id: req.body.id }));
        } catch (error) {
            if (error?.code === "ER_DUP_ENTRY") {
                return res.status(400).json({ error: "Phone already in use" });
            }
            res.status(500).json({ error: "Failed to update phone" });
        }
    },
);

router.patch(
    "/email",
    requires_authority(AUTHORITIES.UPDATE_USER),
    async (req, res, next) => {
        const requiredBodyFields = ["id", "email"];
        const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);
        if (!isRequestBodyValid) {
            return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
        }
        if (!libValidator.isEmail(String(validatedRequestBody.email))) {
            return res.status(400).json({ error: "Missing or Invalid Email" });
        }
        req.body = { id: validatedRequestBody.id, email: String(validatedRequestBody.email).toLowerCase().trim() };
        next();
    },
    async (req, res) => {
        try {
            await patchUserEmailById({ ...req.body });
            await recordActivity({ user_id: req.body.id, key: "UPDATE_EMAIL", values: { email: req.body.email } });
            res.status(200).json(await getUserById({ id: req.body.id }));
        } catch (error) {
            if (error?.code === "ER_DUP_ENTRY") {
                return res.status(400).json({ error: "Email already in use" });
            }
            res.status(500).json({ error: "Failed to update email" });
        }
    },
);

router.patch(
    "/stream-selection-test-allowed",
    parseGuestUser,
    async (req, res, next) => {
        const amount = Number(await getConfigByKey("stream_selection_fees"));

        if (amount > 0) {
            return res.status(400).json({ error: "Amount is not valid to enroll into stream selection test" });
        }
        next()
    },
    async (req, res) => {
        await patchUserStreamSelectionTestAllowedById({ id: req.user.id, stream_selection_test_allowed: true });
        const { createNotification } = require("../libs/notifications");
        await createNotification({
            user_id: req.user.id,
            title: "Psychometric test access granted",
            description: "You can now take the stream selection test.",
            created_by: req.user.id,
        });
        res.sendStatus(200);
    },
);




//tested
router.get("/:id/inquiries", requires_authority(AUTHORITIES.READ_USER_INQUIRIES), async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }
    res.status(200).json(await getInquiriesByUserId({ user_id: req.params.id }));
});

router.get("/:id/notifications", async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    const userId = Number(req.params.id);
    const isSelf = Number(req.user.id) === userId;
    if (!isSelf && !hasRequiredAuthority(req.user.authorities, AUTHORITIES.MANAGE_OTHER_USERS)) {
        return res.status(403).json({ error: "Forbidden" });
    }

    const notifications = await getNotificationsByUserId({ user_id: userId });
    if (isSelf) {
        await markAllSeenByUserId({ user_id: userId });
    }
    res.status(200).json(notifications);
});

//tested
router.get("/:id/enrollments", requires_authority(AUTHORITIES.READ_USER_ENROLLMENTS), async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    const enrollments = await getEnrollmentsByUserId({ user_id: req.params.id });

    for (const enrollment of enrollments) {
        const courses = await getEnrollmentCoursesByEnrollmentId({ enrollment_id: enrollment?.id });
        enrollment.courses = courses?.map(({ title }) => title);
    }

    return res.status(200).json(enrollments);
});

//tested
router.get("/:id/devices", requires_authority(AUTHORITIES.READ_USER_DEVICES), async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    return res.status(200).json(await getDevicesByUserId({ user_id: req.params.id }));
});

//tested
router.get("/:id/wallet-transactions", requires_authority(AUTHORITIES.READ_USER_WALLET_TRANSACTIONS), async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    res.status(200).json(await getWalletTransactionsByUserId({ user_id: req.params.id }));
});

//tested
router.get("/:id/roles", requires_authority(AUTHORITIES.READ_USER_ROLES), async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing User Id" });
    }

    res.status(200).json(await getUserRolesByUserId({ user_id: req.params.id }));
});

//tested
router.post("/", requires_authority(AUTHORITIES.CREATE_USER), async (req, res) => {
    const requiredBodyFields = ["full_name", "email", "phone", "branch_id", "address"];

    const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);

    if (isRequestBodyValid) {
        if ((userId = await addUser({ ...validatedRequestBody }))) {
            await addUserHistory({ user_id: userId, ...validatedRequestBody?.history });

            const user = await getUserById({ id: userId });
            user.history = await getUserHistoryById({ user_id: user.id });

            return res.status(201).json(user);
        }
        res.status(400).json({ error: "Unable To Add User - User Might Already Exist" });
    } else {
        res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
    }
});

router.post("/guest", async (req, res) => {
    const requiredBodyFields = ["full_name", "email", "phone", "address"];

    const token_validity = Number(await getConfigByKey("auth_token_validity"));

    if (!token_validity) {
        return res.status(500).json({ error: "Missing Configuration token_validity" });
    }

    const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);

    if (isRequestBodyValid) {
        await addGuestUser(validatedRequestBody)
        const user = await getUserByEmail({ email: validatedRequestBody?.email });

        addUserHistory({ user_id: user.id, ...validatedRequestBody?.history });

        user.token = generateToken();

        await addInactiveToken({ user_id: user.id, token: user.token, validity: new Date(Date.now() + token_validity * 24 * 60 * 60 * 1000) });

        return res.status(201).json(user);
    }

    return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
});

module.exports = router;

