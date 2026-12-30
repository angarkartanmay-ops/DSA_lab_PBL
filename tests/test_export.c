#include "test.h"

#include <string.h>

#include "export.h"

static int field_is(const char *in, const char *want)
{
    sbuf b;
    sb_init(&b);
    csv_field(&b, in);
    int ok = strcmp(b.buf ? b.buf : "", want) == 0;
    sb_free(&b);
    return ok;
}

void test_export(void)
{
    CHECK(field_is("Aarav Mehta", "Aarav Mehta"));
    CHECK(field_is("Rao, Saanvi", "\"Rao, Saanvi\""));
    CHECK(field_is("say \"hi\"", "\"say \"\"hi\"\"\""));
    CHECK(field_is("two\nlines", "\"two\nlines\""));
    CHECK(field_is("", ""));
    /* a spreadsheet must not run a name as a formula */
    CHECK(field_is("=1+2", "\"'=1+2\""));
    CHECK(field_is("+44 1", "\"'+44 1\""));
    CHECK(field_is("@cmd", "\"'@cmd\""));
    CHECK(field_is("-2", "\"'-2\""));

    registry r;
    char err[256] = "";
    registry_init(&r);
    CHECK(registry_load(&r, "tests/data/department.txt", err, sizeof err) == 0);
    sbuf b;
    sb_init(&b);

    export_students_csv(&b, &r);
    CHECK(strncmp(b.buf, "\xEF\xBB\xBF" "id,name,year,", 16) == 0);
    CHECK(strstr(b.buf, "\r\n22CS025,Siddharth Rao,3,,5,0,") != NULL);
    CHECK(strstr(b.buf, "CS301 (position 1)") != NULL);

    b.len = 0;
    export_courses_csv(&b, &r);
    CHECK(strstr(b.buf, "\r\nCS301,Design and Analysis of Algorithms,0,4,0,0,0,4,4,1,Mon Wed Fri,11:00,12:00,CS201 MA102\r\n") != NULL);

    b.len = 0;
    export_registrations_csv(&b, &r);
    CHECK(strstr(b.buf, "\r\n22CS025,Siddharth Rao,CS301,Design and Analysis of Algorithms,waitlisted,position 1\r\n") != NULL);
    CHECK(strstr(b.buf, "\r\n23CS011,Ishaan Verma,CS101,Programming Fundamentals,passed,\r\n") != NULL);

    b.len = 0;
    export_json(&b, &r);
    json_value *v = json_parse(b.buf, b.len, err, sizeof err);
    CHECK(v != NULL);
    if (v) {
        CHECK(json_get(v, "courses")->len == 26);
        CHECK(json_get(v, "students")->len == 24);
        CHECK(json_get(v, "activity")->type == J_ARR);
    }
    json_free(v);
    sb_free(&b);
    registry_free(&r);
}
