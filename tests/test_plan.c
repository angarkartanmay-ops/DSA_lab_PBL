#include "test.h"

#include <string.h>

#include "plan.h"
#include "registry.h"

static registry R;

static int S(const char *id) { return registry_student(&R, id); }
static int C(const char *code) { return registry_course(&R, code); }

static void load(void)
{
    char err[256] = "";
    registry_free(&R);
    registry_init(&R);
    int rc = registry_load(&R, "tests/data/department.txt", err, sizeof err);
    if (rc != 0)
        fprintf(stderr, "  %s\n", err);
    CHECK(rc == 0);
}

static void test_students(void)
{
    int s, promoted;
    load();
    CHECK(registry_add_student(&R, NULL, "Neha Joshi", 1, -1, NULL, 0, &s) == R_OK);
    CHECK(strcmp(R.s[s].id, "24CS007") == 0 && S("24CS007") == s && R.s[s].active);

    int first_year[] = { C("CS101"), C("CS102"), C("MA101"), C("MA102"), C("PH101"), C("EN101") };
    CHECK(registry_add_student(&R, NULL, "Omar Siddiqui", 2, -1, first_year, 6, &s) == R_OK);
    CHECK(strcmp(R.s[s].id, "23CS017") == 0 && R.s[s].done[C("MA102")]);
    CHECK(registry_add_student(&R, "EX-01", "Exchange Student", 3, -1, NULL, 0, &s) == R_OK);

    CHECK(registry_add_student(&R, NULL, "", 1, -1, NULL, 0, &s) == R_INVALID);
    CHECK(registry_add_student(&R, NULL, "   ", 1, -1, NULL, 0, &s) == R_INVALID);
    CHECK(registry_add_student(&R, NULL, "Name", 5, -1, NULL, 0, &s) == R_INVALID);
    CHECK(registry_add_student(&R, "bad id", "Name", 1, -1, NULL, 0, &s) == R_INVALID);
    CHECK(registry_add_student(&R, "24CS001", "Name", 1, -1, NULL, 0, &s) == R_DUPLICATE);
    int skipped[] = { C("CS101"), C("CS201") };
    CHECK(registry_add_student(&R, NULL, "Name", 2, -1, skipped, 2, &s) == R_PREREQ);
    CHECK(strstr(R.detail, "MA102") != NULL);
    int bogus[] = { 999 };
    CHECK(registry_add_student(&R, NULL, "Name", 2, -1, bogus, 1, &s) == R_NO_COURSE);

    /* removing a student hands their seats to the waitlists */
    int gone = S("22CS021");
    CHECK(registry_remove_student(&R, gone, &promoted) == R_OK && promoted == 2);
    CHECK(S("22CS021") == -1);
    CHECK(registry_is_enrolled(&R, S("22CS025"), C("CS301")));
    CHECK(registry_is_enrolled(&R, S("21CS035"), C("MA301")));
    reg_result rr;
    CHECK(registry_register(&R, gone, C("CS101"), &rr) == R_NO_STUDENT);
    CHECK(registry_remove_student(&R, gone, &promoted) == R_NO_STUDENT);
    /* the id is free again */
    CHECK(registry_add_student(&R, "22CS021", "Aditya Bose", 3, -1, NULL, 0, &s) == R_OK && s != gone);
}

static void test_record(void)
{
    load();
    int tara = S("23CS016");
    CHECK(registry_set_passed(&R, tara, C("CS101"), 1) == R_COMPLETED);
    CHECK(registry_set_passed(&R, tara, C("MA102"), 1) == R_OK);
    CHECK(registry_set_passed(&R, tara, C("MA102"), 0) == R_OK);
    CHECK(registry_set_passed(&R, tara, C("MA102"), 0) == R_NOT_PASSED);
    CHECK(registry_set_passed(&R, tara, C("MA102"), 1) == R_OK);
    CHECK(registry_set_passed(&R, tara, C("CS201"), 1) == R_OK);
    CHECK(registry_set_passed(&R, tara, C("MA102"), 0) == R_DEPENDENTS);
    CHECK(strstr(R.detail, "CS201") != NULL);
    CHECK(registry_set_passed(&R, S("24CS001"), C("CS301"), 1) == R_PREREQ);
    CHECK(registry_set_passed(&R, S("24CS001"), C("CS101"), 1) == R_ENROLLED);
    CHECK(registry_set_passed(&R, S("22CS025"), C("CS301"), 1) == R_WAITING);
    /* CS201 is being taken and needs CS101 */
    CHECK(registry_set_passed(&R, S("23CS011"), C("CS101"), 0) == R_DEPENDENTS);
    CHECK(registry_set_passed(&R, -1, C("CS101"), 1) == R_NO_STUDENT);
    CHECK(registry_set_passed(&R, tara, 999, 1) == R_NO_COURSE);
}

static void test_new_course(void)
{
    load();
    course_spec cloud = { "CS408", "Cloud Computing", 3, 5, DAY_MON | DAY_WED, 14, 1, 0 };
    int c;
    CHECK(registry_add_course(&R, &cloud, &c) == R_OK && c == 26 && R.nc == 27);
    CHECK(C("CS408") == c && tree_find(R.catalog, "CS408") == c && R.g.n == 27);
    int out[8];
    CHECK(registry_search(&R, "cloud", out, 8) == 1 && out[0] == c);
    CHECK(registry_add_prereq(&R, c, C("CS302")) == R_OK);
    reg_result rr;
    CHECK(registry_register(&R, S("21CS031"), c, &rr) == R_OK && !rr.waitlisted);
    CHECK(registry_register(&R, S("24CS001"), c, &rr) == R_PREREQ);
    CHECK(R.s[S("24CS001")].done[c] == 0 && R.s[S("24CS001")].plan[c] == 0);

    course_spec bad = cloud;
    bad.code = "cs409";
    CHECK(registry_add_course(&R, &bad, &c) == R_INVALID);
    bad.code = "CS509";
    CHECK(registry_add_course(&R, &bad, &c) == R_INVALID);
    bad.code = "CS101";
    CHECK(registry_add_course(&R, &bad, &c) == R_DUPLICATE);
    bad = cloud;
    bad.code = "CS409";
    bad.title = "";
    CHECK(registry_add_course(&R, &bad, &c) == R_INVALID);
    bad.title = "X";
    bad.credits = 13;
    CHECK(registry_add_course(&R, &bad, &c) == R_INVALID);
    bad.credits = 3;
    bad.days = 0;
    CHECK(registry_add_course(&R, &bad, &c) == R_INVALID);
    bad.days = DAY_FRI;
    bad.start = 20;
    bad.len = 2;
    CHECK(registry_add_course(&R, &bad, &c) == R_INVALID);
    CHECK(registry_parse_days("MWF") == (DAY_MON | DAY_WED | DAY_FRI));
    CHECK(registry_parse_days("TR") == (DAY_TUE | DAY_THU));
    CHECK(registry_parse_days("X") == -1 && registry_parse_days("") == -1);
}

static void test_manual_plan(void)
{
    load();
    int s = S("24CS002");   /* year 1, taking CS101 and MA101 */
    plan_issue is[16];
    CHECK(plan_place(&R, s, C("CS201"), 1) == R_PLAN);          /* MA102 not planned */
    CHECK(strstr(R.detail, "MA102") != NULL);
    CHECK(plan_place(&R, s, C("MA102"), 1) == R_OK);
    CHECK(plan_place(&R, s, C("CS201"), 1) == R_PLAN);          /* same term is too late */
    CHECK(plan_place(&R, s, C("CS201"), 2) == R_OK);
    CHECK(plan_place(&R, s, C("CS201"), 2) == R_EXISTS);
    CHECK(plan_unplace(&R, s, C("MA102")) == R_PLAN);           /* CS201 relies on it */
    CHECK(plan_place(&R, s, C("MA102"), 2) == R_PLAN);
    CHECK(plan_place(&R, s, C("CS301"), 2) == R_PLAN);
    CHECK(plan_place(&R, s, C("CS301"), 3) == R_OK);

    /* CS102 (Tue 14-16) and MA201 (Tue/Thu 14-15) overlap */
    CHECK(plan_place(&R, s, C("CS102"), 1) == R_OK);
    CHECK(plan_place(&R, s, C("MA201"), 1) == R_PLAN && strstr(R.detail, "overlap"));
    CHECK(plan_place(&R, s, C("MA201"), 2) == R_OK);

    CHECK(plan_issues(&R, s, is, 16) == 0);
    CHECK(plan_term_credits(&R, s, 2) == 7 && plan_last_term(&R, s) == 3);

    int blocked[4], nb;
    CHECK(plan_min_term(&R, s, C("CS401"), blocked, 4, &nb) == 0 && nb == 1 && blocked[0] == C("CS305"));
    CHECK(plan_min_term(&R, s, C("CS305"), blocked, 4, &nb) == 3);
    CHECK(plan_min_term(&R, s, C("MA202"), blocked, 4, &nb) == 1);

    CHECK(plan_place(&R, s, C("CS101"), 1) == R_ENROLLED);
    CHECK(plan_place(&R, S("23CS011"), C("CS101"), 1) == R_COMPLETED);
    CHECK(plan_place(&R, S("22CS025"), C("CS301"), 1) == R_WAITING);
    CHECK(plan_place(&R, s, C("MA202"), 0) == R_TERM && plan_place(&R, s, C("MA202"), 9) == R_TERM);
    CHECK(plan_unplace(&R, s, C("MA202")) == R_NOT_PLANNED);
    CHECK(plan_place(&R, -1, C("MA202"), 1) == R_NO_STUDENT);

    /* dropping a course this term can break a plan: it is reported, not hidden */
    drop_result d;
    CHECK(registry_drop(&R, s, C("CS101"), &d) == R_OK);
    int n = plan_issues(&R, s, is, 16);
    CHECK(n >= 1 && is[0].kind == PLAN_PREREQ && is[0].other == C("CS101"));

    /* registering now takes a course out of the future plan */
    int t = S("24CS003");
    CHECK(plan_place(&R, t, C("MA102"), 1) == R_OK);
    reg_result rr;
    CHECK(registry_register(&R, t, C("MA102"), &rr) == R_OK);
    CHECK(R.s[t].plan[C("MA102")] == 0);

    CHECK(plan_clear(&R, s) == R_OK && plan_last_term(&R, s) == 0);
}

static void test_auto_plan(void)
{
    load();
    int s = S("24CS004"), terms;
    plan_issue is[16];
    CHECK(plan_auto(&R, s, 18, &terms) == R_OK && terms >= 4 && terms <= MAX_TERMS);
    CHECK(plan_issues(&R, s, is, 16) == 0);
    int planned = 0, ok = 1;
    for (int c = 0; c < R.nc; c++) {
        int expected = !R.s[s].done[c] && !registry_is_enrolled(&R, s, c);
        planned += R.s[s].plan[c] != 0;
        if (expected != (R.s[s].plan[c] != 0))
            ok = 0;
    }
    CHECK(ok && planned == R.nc - 1);
    for (int t = 1; t <= terms; t++)
        CHECK(plan_term_credits(&R, s, t) <= 18);

    /* too tight a limit fails and leaves the old plan alone */
    unsigned char before[64];
    memcpy(before, R.s[s].plan, (size_t)R.nc);
    CHECK(plan_auto(&R, s, 6, &terms) == R_PLAN && strstr(R.detail, "raise the limit"));
    CHECK(memcmp(before, R.s[s].plan, (size_t)R.nc) == 0);
    CHECK(plan_auto(&R, s, 30, &terms) == R_INVALID);
    CHECK(plan_auto(&R, s, 5, &terms) == R_INVALID);

    /* waiting on CS301 holds back what depends on it */
    int w = S("22CS025");
    CHECK(plan_auto(&R, w, 20, &terms) == R_OK);
    CHECK(R.s[w].plan[C("CS401")] == 0 && R.s[w].plan[C("CS407")] == 0 && R.s[w].plan[C("CS301")] == 0);
    CHECK(R.s[w].plan[C("CS303")] != 0 && strstr(R.detail, "waitlisted") != NULL);
    CHECK(plan_issues(&R, w, is, 16) == 0);

    /* a student with everything passed has nothing to plan */
    int all[64];
    for (int c = 0; c < R.nc; c++)
        all[c] = c;
    int g;
    CHECK(registry_add_student(&R, NULL, "Graduate", 4, -1, all, R.nc, &g) == R_OK);
    CHECK(plan_auto(&R, g, 18, &terms) == R_OK && terms == 0);
}

void test_plan(void)
{
    registry_init(&R);
    test_students();
    test_record();
    test_new_course();
    test_manual_plan();
    test_auto_plan();
    registry_free(&R);
}
