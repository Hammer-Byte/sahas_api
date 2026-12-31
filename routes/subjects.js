const libExpress = require("express");

const { validateRequestBody } = require("sahas_utils");
const { updateSubjectById, addSubject, getAllSubjects, getSubjectById } = require("../db/subjects");
const {
    addCourseSubject,
    getCourseSubjectById,
    getSubjectByCourseIdAndTitle,
} = require("../db/course_subjects");
const { getChaptersBySubjectId } = require("../db/chapters");
const { getTestConfigurationByChapterId } = require("../db/test_configurations");
const requires_authority = require("../middlewares/requires_authority");
const { AUTHORITIES } = require("../constants");
const { hasRequiredAuthority } = require("../utils");
const { recordActivity } = require("../libs/activities");

const router = libExpress.Router();

//tested
router.patch("/", requires_authority(AUTHORITIES.UPDATE_SUBJECTS), async (req, res) => {
    const requiredBodyFields = ["id", "title"];

    const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);

    if (!isRequestBodyValid) {
        return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
    }

    const existing = await getSubjectById({ id: validatedRequestBody.id });
    if (!existing) {
        return res.status(400).json({ error: "Subject Not Exist" });
    }

    const canSetActive = hasRequiredAuthority(req.user?.authorities, AUTHORITIES.UPDATE_SUBJECT_ACTIVE);
    const active = canSetActive && validatedRequestBody.active != null ? !!validatedRequestBody.active : !!existing.active;

    await updateSubjectById({ ...validatedRequestBody, active });
    await recordActivity({ user_id: req.user?.id, key: "UPDATE_SUBJECT", values: { subject: validatedRequestBody.title } });
    res.status(200).json({ ...validatedRequestBody, active });
});

//tested
router.get("/", requires_authority(AUTHORITIES.READ_SUBJECTS), async (req, res) => {
    //provide all the subjects, hidden ones only to users who can read them
    res.status(200).json(
        await getAllSubjects({
            include_inactive: hasRequiredAuthority(req.user?.authorities, AUTHORITIES.READ_HIDDEN_SUBJECT),
        }),
    );
});

//tested
router.get("/:id", requires_authority(AUTHORITIES.READ_SUBJECTS), async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing Subject id" });
    }
    //provide subject
    const subject = await getSubjectById({ id: req.params.id });
    if (subject && !subject.active && !hasRequiredAuthority(req.user?.authorities, AUTHORITIES.READ_HIDDEN_SUBJECT)) {
        return res.status(403).json({ error: "Subject Is Not Active" });
    }
    res.status(200).json(subject);
});

//tested
router.get("/:id/chapters", requires_authority(AUTHORITIES.READ_SUBJECTS_CHAPTERS), async (req, res) => {
    if (!req.params.id) {
        return res.status(400).json({ error: "Missing Subject id" });
    }
    const subject = await getSubjectById({ id: req.params.id });
    if (subject && !subject.active && !hasRequiredAuthority(req.user?.authorities, AUTHORITIES.READ_HIDDEN_SUBJECT)) {
        return res.status(403).json({ error: "Subject Is Not Active" });
    }

    //provide all the subjects
    const chapters = await getChaptersBySubjectId({
        subject_id: req.params.id,
        include_inactive: hasRequiredAuthority(req.user?.authorities, AUTHORITIES.READ_HIDDEN_CHAPTER),
    });

    for (const chapter of chapters) {
        if (chapter?.test_configuration_id) chapter.testConfiguration = await getTestConfigurationByChapterId({ chapter_id: chapter?.id });
    }

    res.status(200).json(chapters);
});

//tested
router.post(
    "/",
    requires_authority(AUTHORITIES.CREATE_COURSE_SUBJECTS),
    async (req, res, next) => {
        const requiredBodyFields = ["title", "course_id", "view_index"];
        const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);
        if (!isRequestBodyValid) {
            return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
        }
        req.body = validatedRequestBody;
        next();
    },
    async (req, res, next) => {
        if (!!(await getSubjectByCourseIdAndTitle(req.body))) {
            return res.status(400).json({ error: "Subject Already Exist" });
        }
        next();
    },
    async (req, res) => {
        const canSetActive = hasRequiredAuthority(req.user?.authorities, AUTHORITIES.UPDATE_SUBJECT_ACTIVE);
        const active = canSetActive && req.body.active != null ? !!req.body.active : true;

        const subjectId = await addSubject({ ...req.body, active });
        const courseSubjectId = await addCourseSubject({
            course_id: req.body.course_id,
            subject_id: subjectId,
            view_index: req.body.view_index,
        });
        await recordActivity({ user_id: req.user?.id, key: "ADD_SUBJECT", values: { subject: req.body.title } });
        res.status(201).json(await getCourseSubjectById({ id: courseSubjectId }));
    },
);

module.exports = router;
