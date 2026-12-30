#include "test.h"

#include <string.h>

#include "plan.h"
#include "registry.h"

static registry R;

static int S(const char *id) { return registry_student(&R, id); }
static int C(const char *code) { return registry_course(&R, code); }

static int reg(const char *id, const char *code, reg_result *out)
{
    return registry_register(&R, S(id), C(code), out);
}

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

static void test_loaded(void)
{
    load();
    CHECK(R.nc == 26 && R.ns == 24);
    CHECK(R.c[C("CS101")].enrolled == 6 && R.c[C("CS101")].capacity == 6);
    CHECK(R.c[C("CS301")].waitlist.len == 1);
    /* seniority: Karan (year 4) asked after Pooja (year 3) but is first */
    int order[8];
    CHECK(registry_waitlist(&R, C("MA301"), order, 8) == 2);
    CHECK(order[0] == S("21CS035") && order[1] == S("22CS024"));
    CHECK(registry_wait_position(&R, S("22CS024"), C("MA301")) == 2);
    CHECK(tree_find(R.catalog, "CS305") == C("CS305"));
    CHECK(tree_height(R.catalog) <= 6);   /* 26 keys */
    int level[64];
    CHECK(dag_levels(&R.g, level) == 26);
    CHECK(level[C("CS101")] == 1 && level[C("CS201")] == 2 && level[C("CS407")] == 5);
}

static void test_rules(void)
{
    reg_result r;
    load();
    CHECK(registry_register(&R, -1, C("CS101"), &r) == R_NO_STUDENT);
    CHECK(registry_register(&R, S("24CS001"), 999, &r) == R_NO_COURSE);
    CHECK(reg("23CS011", "CS101", &r) == R_COMPLETED);
    CHECK(reg("23CS011", "CS201", &r) == R_ENROLLED);
    CHECK(reg("22CS025", "CS301", &r) == R_WAITING);

    CHECK(reg("23CS016", "CS201", &r) == R_PREREQ);       /* missing MA102 */
    CHECK(r.nmissing == 1 && r.missing[0] == C("MA102"));
    CHECK(reg("24CS002", "CS402", &r) == R_PREREQ && r.nmissing == 3);

    CHECK(reg("22CS026", "CS302", &r) == R_PREREQ && r.missing[0] == C("CS203"));
    CHECK(reg("24CS004", "MA101", &r) == R_OK && !r.waitlisted);
    CHECK(R.s[S("24CS004")].credits == 8);
}

static void test_clash_and_credits(void)
{
    reg_result r;
    load();
    /* 21CS031 holds CS403 (MW 16); MA301 is MW 16 too */
    CHECK(reg("21CS036", "CS403", &r) == R_OK);
    CHECK(reg("21CS036", "MA301", &r) == R_CLASH && r.clash == C("CS403"));
    /* a waitlist place does not block a clash check: 21CS035 waits on MA301 (MW 16) */
    CHECK(reg("21CS035", "CS403", &r) == R_OK);

    /* a full year-2 load without clashes */
    const char *load2[] = { "CS202", "CS203", "CS204", "MA201", "MA202" };
    for (int i = 0; i < 5; i++)
        CHECK(reg("23CS016", load2[i], &r) == R_OK);
    CHECK(R.s[S("23CS016")].credits == 14);

    /* the credit cap, on a small catalog of 8-credit courses */
    registry x;
    char err[256];
    registry_init(&x);
    CHECK(registry_load(&x, "tests/data/credits.txt", err, sizeof err) == 0);
    CHECK(registry_register(&x, 0, 0, &r) == R_OK && registry_register(&x, 0, 1, &r) == R_OK);
    CHECK(registry_register(&x, 0, 2, &r) == R_CREDITS);
    CHECK(x.s[0].credits == 16);
    registry_free(&x);
}

static void test_waitlist_flow(void)
{
    reg_result r;
    drop_result d;
    load();
    int cs301 = C("CS301");
    /* drop frees a seat: the waiting student moves in */
    CHECK(registry_drop(&R, S("22CS021"), cs301, &d) == R_OK);
    CHECK(d.promoted == S("22CS025") && d.nskipped == 0);
    CHECK(registry_is_enrolled(&R, S("22CS025"), cs301));
    CHECK(R.c[cs301].enrolled == 4 && R.c[cs301].waitlist.len == 0);
    CHECK(registry_drop(&R, S("22CS021"), cs301, &d) == R_NOT_REGISTERED);

    /* a waiting student who became ineligible is skipped */
    int ma301 = C("MA301");
    CHECK(reg("21CS035", "CS403", &r) == R_OK);   /* now clashes with MA301 */
    CHECK(registry_drop(&R, S("22CS021"), ma301, &d) == R_OK);
    CHECK(d.nskipped == 1 && d.skipped[0] == S("21CS035") && d.skip_reason[0] == R_CLASH);
    CHECK(d.promoted == S("22CS024"));

    /* leaving a waitlist */
    CHECK(registry_drop(&R, S("21CS034"), C("CS402"), &d) == R_OK && d.was_waiting);
    CHECK(R.c[C("CS402")].waitlist.len == 0);

    /* capacity: cannot go below enrollment; raising promotes */
    int promoted;
    CHECK(registry_set_capacity(&R, C("CS402"), 2, &promoted) == R_CAPACITY);
    CHECK(reg("21CS035", "CS402", &r) == R_OK && r.waitlisted && r.position == 1);
    CHECK(registry_set_capacity(&R, C("CS402"), 4, &promoted) == R_OK && promoted == 1);
    CHECK(registry_is_enrolled(&R, S("21CS035"), C("CS402")));
    CHECK(registry_set_capacity(&R, C("CS402"), 0, &promoted) == R_CAPACITY);
}

static void test_curriculum(void)
{
    load();
    curriculum_edit e;
    CHECK(registry_undo(&R, &e) == R_NO_UNDO);
    CHECK(registry_add_prereq(&R, C("CS101"), C("CS407")) == R_CYCLE);
    CHECK(registry_add_prereq(&R, C("CS201"), C("CS201")) == R_SELF);
    CHECK(registry_add_prereq(&R, C("CS201"), C("CS101")) == R_EXISTS);
    CHECK(registry_add_prereq(&R, C("CS404"), C("CS301")) == R_OK);
    CHECK(registry_remove_prereq(&R, C("CS201"), C("MA102")) == R_OK);
    CHECK(registry_remove_prereq(&R, C("CS201"), C("MA102")) == R_NO_EDGE);

    reg_result r;
    CHECK(registry_check(&R, S("23CS016"), C("CS201"), &r) != R_PREREQ);   /* MA102 no longer needed */

    CHECK(registry_undo(&R, &e) == R_OK && !e.add && e.course == C("CS201"));
    CHECK(dag_has(&R.g, C("CS201"), C("MA102")));
    CHECK(registry_undo(&R, &e) == R_OK && e.add);
    CHECK(!dag_has(&R.g, C("CS404"), C("CS301")));
    CHECK(registry_undo(&R, &e) == R_NO_UNDO);
}

static void test_search(void)
{
    load();
    int out[32];
    int n = registry_search(&R, "data", out, 32);
    CHECK(n == 3);   /* Data Structures, Data Structures Lab, Database Systems */
    n = registry_search(&R, "data lab", out, 32);
    CHECK(n == 1 && out[0] == C("CS204"));
    n = registry_search(&R, "cs4", out, 32);
    CHECK(n == 7);
    CHECK(registry_search(&R, "quantum", out, 32) == 0);
    CHECK(registry_search(&R, "", out, 32) == 0);
    CHECK(registry_search(&R, "  ,,  ", out, 32) == 0);
}

static void test_load_errors(void)
{
    const char *bad[] = { "tests/data/cycle.txt", "tests/data/bad_course.txt", "tests/data/unknown.txt", "tests/data/none.txt" };
    for (int i = 0; i < 4; i++) {
        registry x;
        char err[256] = "";
        registry_init(&x);
        CHECK(registry_load(&x, bad[i], err, sizeof err) == -1 && err[0]);
        registry_free(&x);
    }
}

/* a course you only wait for is not part of the plan any more */
static void test_waitlist_leaves_plan(void)
{
    reg_result r;
    load();
    int s = S("22CS026"), cs301 = C("CS301");
    CHECK(plan_place(&R, s, cs301, 1) == R_OK);
    CHECK(reg("22CS026", "CS301", &r) == R_OK && r.waitlisted);
    CHECK(R.s[s].plan[cs301] == 0);
    /* and a course it depends on cannot be unticked while waiting */
    CHECK(registry_set_passed(&R, s, C("CS201"), 0) == R_DEPENDENTS);
    CHECK(strstr(R.detail, "CS301") != NULL);
}

static void test_long_waitlist(void)
{
    reg_result r;
    load();
    for (int i = 0; i < 70; i++) {
        char id[16];
        int s;
        snprintf(id, sizeof id, "W%03d", i);
        CHECK(registry_add_student(&R, id, "Waiting Student", 1, -1, NULL, 0, &s) == R_OK);
        CHECK(registry_register(&R, s, C("CS101"), &r) == R_OK);
    }
    int order[100];
    CHECK(registry_waitlist(&R, C("CS101"), order, 100) == 70);
    CHECK(order[0] == S("W000") && order[69] == S("W069"));
}

/* limits count characters, not bytes, and only well-formed UTF-8 is stored */
static void test_names(void)
{
    int s;
    load();
    const char *hindi = "\xe0\xa4\x85\xe0\xa4\xa6\xe0\xa4\xbf\xe0\xa4\xa4\xe0\xa4\xbf "
                        "\xe0\xa4\xb6\xe0\xa5\x8d\xe0\xa4\xb0\xe0\xa5\x80\xe0\xa4\xb5\xe0\xa4\xbe"
                        "\xe0\xa4\xb8\xe0\xa5\x8d\xe0\xa4\xa4\xe0\xa4\xb5 "
                        "\xe0\xa4\x95\xe0\xa5\x81\xe0\xa4\xb2\xe0\xa4\x95\xe0\xa4\xb0\xe0\xa5\x8d\xe0\xa4\xa3\xe0\xa5\x80";
    CHECK(registry_add_student(&R, NULL, hindi, 1, -1, NULL, 0, &s) == R_OK);
    CHECK(strcmp(R.s[s].name, hindi) == 0);
    CHECK(registry_add_student(&R, NULL, "bad\xff\xfe", 1, -1, NULL, 0, &s) == R_INVALID);
    CHECK(registry_add_student(&R, NULL, "cut \xe0\xa4", 1, -1, NULL, 0, &s) == R_INVALID);
    char forty_eight[64] = "";
    memset(forty_eight, 'x', 48);
    CHECK(registry_add_student(&R, NULL, forty_eight, 1, -1, NULL, 0, &s) == R_INVALID);
    forty_eight[47] = '\0';
    CHECK(registry_add_student(&R, NULL, forty_eight, 1, -1, NULL, 0, &s) == R_OK);
}

/* automatic ids: a huge custom serial is ignored, and a full year is refused
 * instead of looping forever */
static void test_auto_ids(void)
{
    int s, rc = R_OK, n = 0;
    load();
    CHECK(registry_add_student(&R, "21CS2147483647", "Big Serial", 4, -1, NULL, 0, &s) == R_OK);
    CHECK(registry_add_student(&R, NULL, "Next One", 4, -1, NULL, 0, &s) == R_OK);
    CHECK(strlen(R.s[s].id) == 7);
    while (n++ < 1100 && (rc = registry_add_student(&R, NULL, "Filler", 4, -1, NULL, 0, &s)) == R_OK)
        ;
    CHECK(rc == R_DUPLICATE);
    CHECK(n <= 1001);
}

static void test_long_line(void)
{
    const char *path = "build/long_line.txt";
    FILE *fp = fopen(path, "w");
    CHECK(fp != NULL);
    if (!fp)
        return;
    fputs("C|CS101|Alpha|4|5|M|9|1\nS|L1|Long Record|4|", fp);
    for (int i = 0; i < 150; i++)
        fputs("CS101,", fp);
    fputs("CS101\n", fp);
    fclose(fp);
    registry x;
    char err[256] = "";
    registry_init(&x);
    CHECK(registry_load(&x, path, err, sizeof err) == 0 && x.ns == 1);
    registry_free(&x);
    remove(path);
}

/* a broken catalog must leave the running data alone */
static void test_reload(void)
{
    char err[256] = "";
    load();
    int s;
    CHECK(registry_add_student(&R, "KEEP1", "Kept Student", 1, -1, NULL, 0, &s) == R_OK);
    CHECK(registry_reload(&R, "tests/data/bad_course.txt", err, sizeof err) == -1 && err[0]);
    CHECK(R.nc == 26 && registry_student(&R, "KEEP1") >= 0);
    CHECK(registry_reload(&R, "tests/data/department.txt", err, sizeof err) == 0);
    CHECK(R.nc == 26 && registry_student(&R, "KEEP1") < 0 && R.log.len == 0);
}

void test_registry(void)
{
    registry_init(&R);
    test_loaded();
    test_rules();
    test_clash_and_credits();
    test_waitlist_flow();
    test_curriculum();
    test_search();
    test_load_errors();
    test_waitlist_leaves_plan();
    test_long_waitlist();
    test_names();
    test_auto_ids();
    test_long_line();
    test_reload();
    registry_free(&R);
}
