#include "test.h"

#include <stdlib.h>
#include <string.h>
#include <strings.h>

#include "roster.h"
#include "sort.h"

static int by_tens(const void *ctx, int a, int b)
{
    (void)ctx;
    return a / 10 - b / 10;
}

static void test_sorting(void)
{
    int v[] = { 35, 12, 31, 5, 19, 33, 11 };
    CHECK(merge_sort(v, 7, by_tens, NULL) == 0);
    int want[] = { 5, 12, 19, 11, 35, 31, 33 };   /* stable: equal keys keep their order */
    CHECK(memcmp(v, want, sizeof v) == 0);
    CHECK(merge_sort(v, 0, by_tens, NULL) == 0);
    CHECK(merge_sort(v, 1, by_tens, NULL) == 0);

    /* every length, so that the last run is short in every possible way */
    for (int n = 2; n < 70; n++) {
        int w[70], ok = 1;
        for (int i = 0; i < n; i++)
            w[i] = i * 10;
        shuffle(w, n, (uint32_t)n);
        merge_sort(w, n, by_tens, NULL);
        for (int i = 0; i < n; i++)
            ok &= w[i] == i * 10;
        CHECK(ok);
    }

    int a[50], b[50], c[50], seen[50] = { 0 }, all = 1;
    for (int i = 0; i < 50; i++)
        a[i] = b[i] = c[i] = i;
    shuffle(a, 50, 7);
    shuffle(b, 50, 7);
    shuffle(c, 50, 8);
    CHECK(memcmp(a, b, sizeof a) == 0);
    CHECK(memcmp(a, c, sizeof a) != 0);
    for (int i = 0; i < 50; i++)
        seen[a[i]]++;
    for (int i = 0; i < 50; i++)
        all &= seen[i] == 1;
    CHECK(all);

    /* the 6 orders of 3 items come up about equally often */
    int count[27] = { 0 };
    for (uint32_t seed = 0; seed < 6000; seed++) {
        int t[] = { 0, 1, 2 };
        shuffle(t, 3, seed);
        count[t[0] * 9 + t[1] * 3 + t[2]]++;
    }
    int fair = 1;
    for (int i = 0; i < 27; i++)
        fair &= !count[i] || (count[i] > 850 && count[i] < 1150);
    CHECK(fair);
}

static int matches(const registry *r, const char *key, const char *value, const char *key2, const char *value2)
{
    roster_filter f;
    int who[64];
    roster_filter_init(&f);
    if (roster_filter_set(r, &f, key, value) != 0 || (key2 && roster_filter_set(r, &f, key2, value2) != 0))
        return -1;
    return roster_select(r, &f, who);
}

static void test_filters(void)
{
    registry r;
    char err[256] = "";
    registry_init(&r);
    CHECK(registry_load(&r, "tests/data/programs.txt", err, sizeof err) == 0);
    CHECK(matches(&r, "q", "", NULL, NULL) == 3);
    CHECK(matches(&r, "q", "ASH", NULL, NULL) == 1);
    CHECK(matches(&r, "q", "1rv26", NULL, NULL) == 2);
    CHECK(matches(&r, "program", "CS", NULL, NULL) == 2);
    CHECK(matches(&r, "program", "CS", "year", "1") == 1);
    CHECK(matches(&r, "program", "XX", NULL, NULL) == -1);
    CHECK(matches(&r, "year", "5", NULL, NULL) == -1);
    CHECK(matches(&r, "year", "12", NULL, NULL) == -1);
    CHECK(matches(&r, "section", "b", NULL, NULL) == -1);
    CHECK(matches(&r, "section", "none", NULL, NULL) == 3);
    CHECK(matches(&r, "section", "A", NULL, NULL) == 0);
    CHECK(matches(&r, "sort", "height", NULL, NULL) == -1);
    CHECK(matches(&r, "height", "tall", NULL, NULL) == -1);
    /* MA111 has two seats: Asha and Binu; Chetan (year 2) waits */
    CHECK(matches(&r, "course", "MA111", NULL, NULL) == 3);
    CHECK(matches(&r, "course", "MA111", "with", "enrolled") == 2);
    CHECK(matches(&r, "course", "MA111", "with", "waiting") == 1);
    CHECK(matches(&r, "course", "ES113A", "with", "passed") == 1);
    CHECK(matches(&r, "course", "CS233", "with", "eligible") == 1);
    CHECK(matches(&r, "course", "NOPE", NULL, NULL) == -1);
    CHECK(matches(&r, "status", "waiting", NULL, NULL) == 1);
    CHECK(matches(&r, "status", "idle", NULL, NULL) == 0);
    /* Chetan has two rows of year 1 left: Mathematics One and Two */
    int chetan = registry_student(&r, "1RV25CS001");
    CHECK(roster_backlog(&r, chetan) == 2);
    CHECK(matches(&r, "status", "backlog", NULL, NULL) == 1);
    CHECK(roster_waiting(&r, chetan) == 1);
    CHECK(roster_credits_passed(&r, chetan) == 6);

    roster_filter f;
    int who[3];
    roster_filter_init(&f);
    f.sort = SORT_ID;
    CHECK(roster_select(&r, &f, who) == 3 && who[0] == chetan);
    f.sort = SORT_PASSED;
    CHECK(roster_select(&r, &f, who) == 3 && who[0] == chetan);
    f.sort = SORT_CREDITS;
    CHECK(roster_select(&r, &f, who) == 3 && strcmp(r.s[who[0]].name, "Asha") == 0);
    f.sort = SORT_NAME;
    CHECK(roster_select(&r, &f, who) == 3 && strcmp(r.s[who[2]].name, "Chetan") == 0);

    /* one request for everybody */
    bulk_result b;
    int cs = registry_course(&r, "CS233");
    CHECK(roster_register(&r, who, 3, cs, 1, &b) == R_OK);
    CHECK(b.enrolled == 1 && b.refused == 2 && b.reasons[R_PROGRAM] == 1 && b.reasons[R_SEMESTER] == 1);
    CHECK(r.c[cs].enrolled == 0);
    long logged = r.log_seq;
    CHECK(roster_register(&r, who, 3, cs, 0, &b) == R_OK);
    CHECK(b.enrolled == 1 && b.refused == 2 && r.c[cs].enrolled == 1);
    CHECK(r.log_seq == logged + 1);
    registry_free(&r);
}

/* 23 first-year CS students, names out of order, and 2 of ME. */
static void fill(registry *r)
{
    char err[256] = "", name[16];
    registry_init(r);
    CHECK(registry_load(r, "tests/data/programs.txt", err, sizeof err) == 0);
    int cs = registry_program(r, "CS"), me = registry_program(r, "ME");
    for (int i = 0; i < 22; i++) {
        snprintf(name, sizeof name, "%c student", 'b' + i * 7 % 22);
        CHECK(registry_add_student(r, NULL, name, 1, cs, NULL, 0, NULL) == R_OK);
    }
    CHECK(registry_add_student(r, NULL, "Zed", 1, me, NULL, 0, NULL) == R_OK);
}

static int size_of(const registry *r, int program, int section)
{
    int n = 0;
    for (int s = 0; s < r->ns; s++)
        n += r->s[s].active && r->s[s].year == 1 && r->s[s].program == program && r->s[s].section == section;
    return n;
}

static void test_sections(void)
{
    registry r;
    int groups;
    fill(&r);
    int cs = registry_program(&r, "CS"), me = registry_program(&r, "ME");

    CHECK(sections_make(&r, cs, 1, SPLIT_ALPHABETICAL, 3, 0, 0, &groups) == R_OK && groups == 1);
    CHECK(size_of(&r, cs, 1) == 8 && size_of(&r, cs, 2) == 8 && size_of(&r, cs, 3) == 7);
    CHECK(size_of(&r, me, 0) == 2);
    int ordered = 1;
    for (int a = 0; a < r.ns; a++)
        for (int b = 0; b < r.ns; b++)
            if (r.s[a].section && r.s[b].section && r.s[a].section < r.s[b].section)
                ordered &= strcasecmp(r.s[a].name, r.s[b].name) < 0;
    CHECK(ordered);

    /* 23 students with at most 6 each need 4 sections */
    CHECK(sections_make(&r, cs, 1, SPLIT_RANDOM, 0, 6, 42, &groups) == R_OK);
    CHECK(size_of(&r, cs, 1) == 6 && size_of(&r, cs, 4) == 5 && size_of(&r, cs, 5) == 0);
    int first[64], same = 1;
    for (int s = 0; s < r.ns; s++)
        first[s] = r.s[s].section;
    CHECK(sections_make(&r, cs, 1, SPLIT_RANDOM, 4, 0, 43, &groups) == R_OK);
    for (int s = 0; s < r.ns; s++)
        same &= first[s] == r.s[s].section;
    CHECK(!same);
    CHECK(sections_make(&r, cs, 1, SPLIT_RANDOM, 4, 0, 42, &groups) == R_OK);
    same = 1;
    for (int s = 0; s < r.ns; s++)
        same &= first[s] == r.s[s].section;
    CHECK(same);

    /* undo goes back one step, once */
    CHECK(sections_clear(&r, cs, 1) == R_OK && size_of(&r, cs, 0) == 23);
    CHECK(sections_clear(&r, cs, 1) == R_INVALID);
    CHECK(sections_undo(&r) == R_OK && size_of(&r, cs, 1) == 6);
    CHECK(sections_undo(&r) == R_NO_UNDO);
    CHECK(sections_move(&r, registry_student(&r, "1RV26CS001"), 9) == R_OK && size_of(&r, cs, 9) == 1);
    CHECK(sections_move(&r, 0, 27) == R_INVALID && sections_move(&r, 0, -1) == R_INVALID);
    CHECK(sections_undo(&r) == R_OK && size_of(&r, cs, 9) == 0);

    /* refusals change nothing */
    CHECK(sections_make(&r, me, 1, SPLIT_RANDOM, 3, 0, 1, &groups) == R_INVALID);
    CHECK(strstr(r.detail, "ME year 1 has 2 students") != NULL);
    CHECK(sections_make(&r, me, 3, SPLIT_RANDOM, 1, 0, 1, &groups) == R_INVALID);
    CHECK(sections_make(&r, cs, 1, SPLIT_RANDOM, 27, 0, 1, &groups) == R_INVALID);
    CHECK(sections_make(&r, cs, 1, SPLIT_RANDOM, 0, 0, 1, &groups) == R_INVALID);
    CHECK(sections_make(&r, ANY, 4, SPLIT_RANDOM, 2, 0, 1, &groups) == R_INVALID);
    CHECK(size_of(&r, cs, 1) == 6 && size_of(&r, me, 0) == 2);

    /* every class at once: the small ones get fewer sections */
    CHECK(sections_make(&r, ANY, 0, SPLIT_ALPHABETICAL, 3, 0, 0, &groups) == R_OK && groups == 3);
    CHECK(size_of(&r, cs, 3) == 7 && size_of(&r, me, 1) == 1 && size_of(&r, me, 2) == 1);

    /* balanced: the credits passed differ by one student's worth at most */
    int ma = registry_course(&r, "MA111"), i = 0;
    for (int s = 0; s < r.ns; s++)
        if (r.s[s].program == cs && r.s[s].year == 1 && i++ % 2)
            r.s[s].done[ma] = 1;
    CHECK(sections_make(&r, cs, 1, SPLIT_BALANCED, 2, 0, 0, &groups) == R_OK);
    int sum[3] = { 0 };
    for (int s = 0; s < r.ns; s++)
        if (r.s[s].program == cs && r.s[s].year == 1)
            sum[r.s[s].section] += roster_credits_passed(&r, s);
    CHECK(abs(size_of(&r, cs, 1) - size_of(&r, cs, 2)) == 1 && abs(sum[1] - sum[2]) <= 4);
    registry_free(&r);
}

void test_roster(void)
{
    test_sorting();
    test_filters();
    test_sections();
}
