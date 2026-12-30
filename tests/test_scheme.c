#include "test.h"

#include <string.h>

#include "plan.h"
#include "registry.h"

static registry R;

static int S(const char *id) { return registry_student(&R, id); }
static int C(const char *code) { return registry_course(&R, code); }

static void load(const char *path)
{
    char err[256] = "";
    registry_free(&R);
    registry_init(&R);
    int rc = registry_load(&R, path, err, sizeof err);
    if (rc != 0)
        fprintf(stderr, "  %s\n", err);
    CHECK(rc == 0);
}

static int check(const char *id, const char *code, reg_result *r)
{
    return registry_check(&R, S(id), C(code), r);
}

static void test_register(void)
{
    reg_result r;
    load("tests/data/programs.txt");
    int cs = registry_program(&R, "CS");
    CHECK(R.np == 2 && R.nrows == 10 && registry_program(&R, "XX") == -1);
    CHECK(registry_program_credits(&R, cs, 0) == 22 && registry_program_credits(&R, cs, 3) == 4);
    CHECK(registry_semester(&R, S("1RV26CS001")) == 1 && registry_semester(&R, S("1RV25CS001")) == 3);

    CHECK(check("1RV26CS001", "ME114", &r) == R_PROGRAM);
    CHECK(check("1RV26CS001", "ES113B", &r) == R_CHOICE && r.other == C("ES113A"));
    CHECK(check("1RV26CS001", "ES123B", &r) == R_SEMESTER);
    CHECK(check("1RV26CS001", "CS233", &r) == R_SEMESTER);   /* odd, but two years ahead */
    CHECK(check("1RV25CS001", "CS233", &r) == R_OK);
    CHECK(check("1RV25CS001", "CS139", &r) == R_OK);         /* an audit course has 0 credits */
    CHECK(check("1RV25CS001", "ES113B", &r) == R_CHOICE);

    /* the same subject under its other code */
    int s;
    CHECK(registry_add_student(&R, NULL, "Dia", 2, cs, (int[]){ C("ES123A") }, 1, &s) == R_OK);
    CHECK(strcmp(R.s[s].id, "1RV25CS002") == 0);
    CHECK(registry_check(&R, s, C("ES113A"), &r) == R_CHOICE && r.other == C("ES123A"));
    CHECK(registry_check(&R, s, C("ES113B"), &r) == R_OK);

    /* a course outside every program is open to all */
    course_spec open = { "CS150", "Chess", 1, 5, DAY_FRI, 17, 1, 0 };
    int c;
    CHECK(registry_add_course(&R, &open, &c) == R_OK && registry_check(&R, S("1RV26ME001"), c, &r) == R_OK);
    open.code = "CS150ABC";
    CHECK(registry_add_course(&R, &open, &c) == R_OK);
    open.code = "CS150ab";
    CHECK(registry_add_course(&R, &open, &c) == R_INVALID);
    open.code = "CS151";
    open.semester = 9;
    CHECK(registry_add_course(&R, &open, &c) == R_INVALID);
}

static void test_records(void)
{
    int s, cs, me;
    load("tests/data/programs.txt");
    cs = registry_program(&R, "CS");
    me = registry_program(&R, "ME");
    CHECK(registry_add_student(&R, NULL, "No Program", 1, -1, NULL, 0, &s) == R_INVALID);
    CHECK(registry_add_student(&R, NULL, "Bad Program", 1, 7, NULL, 0, &s) == R_INVALID);
    CHECK(registry_add_student(&R, NULL, "Wrong", 2, me, (int[]){ C("CS233") }, 1, &s) == R_PROGRAM);
    CHECK(registry_add_student(&R, NULL, "Both", 2, cs, (int[]){ C("ES113A"), C("ES113B") }, 2, &s) == R_CHOICE);
    CHECK(registry_add_student(&R, NULL, "Twice", 2, cs, (int[]){ C("ES113A"), C("ES123A") }, 2, &s) == R_CHOICE);
    CHECK(registry_set_passed(&R, S("1RV26ME001"), C("CS233"), 1) == R_PROGRAM);
    CHECK(registry_set_passed(&R, S("1RV26CS001"), C("ES113B"), 1) == R_CHOICE);
}

static void test_plans(void)
{
    plan_issue is[16];
    int terms, blocked[4], nb;
    load("tests/data/programs.txt");
    int s = S("1RV26CS001");
    CHECK(plan_term_semester(&R, s, 1) == 2);
    CHECK(plan_place(&R, s, C("CS233"), 1) == R_PLAN && strstr(R.detail, "semester 3") != NULL);
    CHECK(plan_place(&R, s, C("CS233"), 2) == R_OK);
    CHECK(plan_place(&R, s, C("CS343"), 4) == R_PLAN);   /* even semesters only */
    CHECK(plan_min_term(&R, s, C("CS343"), blocked, 4, &nb) == 3);
    CHECK(plan_place(&R, s, C("ES123A"), 1) == R_PLAN);  /* Electronics is being taken as ES113A */
    CHECK(plan_place(&R, s, C("ES123B"), 1) == R_OK);
    CHECK(plan_place(&R, s, C("ME114"), 2) == R_PROGRAM);
    CHECK(plan_issues(&R, s, is, 16) == 0);

    CHECK(plan_auto(&R, s, 22, &terms) == R_OK && terms == 3);
    CHECK(R.s[s].plan[C("MA121")] == 1 && R.s[s].plan[C("ES123B")] == 1 && !R.s[s].plan[C("ES123A")]);
    CHECK(R.s[s].plan[C("CS233")] == 2 && R.s[s].plan[C("CS139")] == 2 && R.s[s].plan[C("CS343")] == 3);
    CHECK(!R.s[s].plan[C("ME114")] && plan_issues(&R, s, is, 16) == 0);

    /* taking one option now removes the other from the plan */
    int c = S("1RV26ME001");
    CHECK(plan_auto(&R, c, 22, &terms) == R_OK && terms == 2);   /* Workshop returns next year */
    CHECK(R.s[c].plan[C("ME114")] == 2 && R.s[c].plan[C("MA121")] == 1);
}

/* the shipped catalog: the totals printed in RVCE's scheme tables */
static void test_catalog(void)
{
    static const struct { const char *program; int semester, rows, credits; } want[] = {
        { "CS", 1, 8, 20 }, { "CS", 2, 8, 20 }, { "CS", 3, 8, 22 }, { "CS", 4, 8, 22 },
        { "CD", 3, 8, 22 }, { "CD", 4, 8, 22 }, { "CI", 3, 8, 22 }, { "CI", 4, 8, 22 },
        { "CY", 3, 8, 22 }, { "CY", 4, 8, 22 }, { "CS22", 7, 6, 20 }, { "CS22", 8, 1, 12 },
    };
    static const char *first_year[] = { "CS", "BT", "CD", "CY", "CI", "EC", "EE", "ET", "AS", "CH", "IM", "ME", "CV" };
    load("data/catalog.txt");
    CHECK(R.np == 14);
    for (size_t i = 0; i < sizeof first_year / sizeof first_year[0]; i++)
        for (int sem = 1; sem <= 2; sem++)
            CHECK(registry_program_credits(&R, registry_program(&R, first_year[i]), sem) == 20);
    for (size_t i = 0; i < sizeof want / sizeof want[0]; i++) {
        int p = registry_program(&R, want[i].program), rows = 0;
        for (int k = 0; k < R.nrows; k++)
            rows += R.rows[k].program == p && R.rows[k].semester == want[i].semester;
        CHECK(p >= 0 && rows == want[i].rows && registry_program_credits(&R, p, want[i].semester) == want[i].credits);
    }
    int split = 1, order = 1;
    for (int c = 0; c < R.nc; c++)
        split &= R.c[c].ltp[0] + R.c[c].ltp[1] + R.c[c].ltp[2] == R.c[c].credits || R.c[c].credits == 0;
    CHECK(split);
    /* a prerequisite comes earlier in every program that has the course */
    for (int k = 0; k < R.nrows; k++)
        for (int o = 0; o < R.rows[k].noptions; o++) {
            const int_vec *pre = &R.g.pre[R.rows[k].option[o]];
            for (int i = 0; i < pre->n; i++) {
                int row = registry_row(&R, R.rows[k].program, pre->v[i]);
                order &= row >= 0 && R.rows[row].semester < R.rows[k].semester;
            }
        }
    CHECK(order);
    /* every student can plan the rest of the program without a problem */
    int planned = 1;
    for (int s = 0; s < R.ns; s++) {
        plan_issue is[4];
        int terms;
        int ok = plan_auto(&R, s, MAX_CREDITS, &terms) == R_OK && plan_issues(&R, s, is, 4) == 0;
        if (!ok)
            fprintf(stderr, "  %s: %s\n", R.s[s].id, R.detail);
        planned &= ok;
    }
    CHECK(planned);
}

void test_scheme(void)
{
    registry_init(&R);
    test_register();
    test_records();
    test_plans();
    test_catalog();
    registry_free(&R);
}
