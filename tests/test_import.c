#include "test.h"

#include <string.h>

#include "export.h"
#include "import.h"
#include "roster.h"

static int load(registry *r, const char *path)
{
    char err[256] = "";
    registry_init(r);
    return registry_load(r, path, err, sizeof err);
}

void test_import(void)
{
    static import_result in;
    registry r;
    CHECK(load(&r, "tests/data/programs.txt") == 0);
    int before = r.ns;

    const char *csv =
        "\xEF\xBB\xBF" "Name,USN,Branch,Year,Section,Passed,Phone\r\n"
        "\"Rao, Saanvi\",1RV26CS050,cs,1,b,,99\r\n"
        "\r\n"
        "Dev \"\"D\"\" Shah,,ME,1\r\n"
        "\"two\nlines\",,CS,1,,\n"                  /* a control character in the name */
        "No Year,,CS,,,\n"
        "Wrong Program,,XY,1,,\n"
        "Bad Section,,CS,1,AB,\n"
        "Bad Course,,CS,2,,NOPE\n"
        "Skips Prerequisite,,CS,2,,MA121\n"
        "Passed Two,,CS,2,A,\"MA111 MA121 MA111\"\n"
        "Again,1RV26CS050,CS,1,,";
    CHECK(import_students(&r, csv, 1, &in) == R_OK);
    CHECK(in.rows == 10 && in.added == 3 && in.failed == 7 && r.ns == before);
    CHECK(registry_student(&r, "1RV26CS050") < 0);
    long logged = r.log_seq;
    CHECK(import_students(&r, csv, 0, &in) == R_OK);
    CHECK(in.added == 3 && r.ns == before + 3 && r.log_seq == logged + 1);
    CHECK(in.errors[0].line == 5 && in.errors[1].line == 7);   /* after the row that spans two lines */
    CHECK(strstr(in.errors[2].why, "\"XY\" is not the code") != NULL);
    CHECK(strstr(in.errors[5].why, "MA121 is marked passed but its prerequisite MA111 is not") != NULL);
    CHECK(strstr(in.errors[6].why, "already in use") != NULL);
    int s = registry_student(&r, "1RV26CS050");
    CHECK(s >= 0 && strcmp(r.s[s].name, "Rao, Saanvi") == 0 && r.s[s].section == 2);
    CHECK(strcmp(r.s[s + 1].name, "Dev \"\"D\"\" Shah") == 0 && r.s[s + 1].section == 0);
    CHECK(r.s[s + 2].done[registry_course(&r, "MA121")] && r.s[s + 2].section == 1);

    /* other separators, and files that are not usable at all */
    CHECK(import_students(&r, "name;program;year\nSemi, Colon;CS;1\n", 1, &in) == R_OK && in.added == 1);
    CHECK(import_students(&r, "name\tprogram\tyear\nTab\tCS\t1", 1, &in) == R_OK && in.added == 1);
    CHECK(import_students(&r, "name,program,year\rOld Mac,CS,1\r", 1, &in) == R_OK && in.added == 1);
    CHECK(import_students(&r, "", 0, &in) == R_INVALID);
    CHECK(import_students(&r, "name,year\nA,1\n", 0, &in) == R_INVALID && strstr(r.detail, "program") != NULL);
    CHECK(import_students(&r, "name,program,year\n", 0, &in) == R_OK && in.rows == 0);
    CHECK(import_students(&r, "name,program,year\n\"open quote,CS,1\n", 0, &in) == R_OK && in.failed == 1);
    registry_free(&r);

    /* what "Export data" writes can be read back into an empty college */
    CHECK(load(&r, "data/catalog.txt") == 0);
    int groups, promoted, n = 0, who[64];
    CHECK(sections_make(&r, ANY, 0, SPLIT_ALPHABETICAL, 2, 0, 0, &groups) == R_OK);
    roster_filter f;
    roster_filter_init(&f);
    n = roster_select(&r, &f, who);
    sbuf a, b;
    sb_init(&a);
    sb_init(&b);
    export_sections_csv(&a, &r, who, n);
    export_students_csv(&b, &r, who, n);
    for (int i = 0; i < n; i++)
        registry_remove_student(&r, who[i], &promoted);
    CHECK(import_students(&r, b.buf, 0, &in) == R_OK);
    CHECK(in.added == n && in.failed == 0);
    b.len = 0;
    n = roster_select(&r, &f, who);
    export_sections_csv(&b, &r, who, n);
    CHECK(strcmp(a.buf, b.buf) == 0);
    sb_free(&a);
    sb_free(&b);
    registry_free(&r);
}
