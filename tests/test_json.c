#include "test.h"

#include <math.h>
#include <string.h>

#include "json.h"

static json_value *parse(const char *s)
{
    char err[128];
    return json_parse(s, strlen(s), err, sizeof err);
}

static int rejects(const char *s)
{
    json_value *v = parse(s);
    json_free(v);
    return v == NULL;
}

void test_json(void)
{
    json_value *v = parse(" {\"location\":\"N12\",\"severity\":4,\"tags\":[1,2.5,-3e2,true,null],"
                          "\"note\":\"a\\\"b\\u00e9\\ud83d\\ude91\"} ");
    CHECK(v && v->type == J_OBJ);
    CHECK(strcmp(json_get_str(v, "location"), "N12") == 0);
    double n;
    CHECK(json_get_num(v, "severity", &n) == 0 && n == 4);
    CHECK(json_get_num(v, "location", &n) == -1);
    CHECK(json_get_str(v, "missing") == NULL);
    const json_value *tags = json_get(v, "tags");
    CHECK(tags && tags->type == J_ARR && tags->len == 5);
    CHECK(tags->items[2]->num == -300 && tags->items[3]->boolean == 1);
    CHECK(strcmp(json_get_str(v, "note"), "a\"b\xc3\xa9\xf0\x9f\x9a\x91") == 0);
    json_free(v);

    v = parse("{\"e\":\"\",\"\":\"\"}");
    CHECK(v && json_get_str(v, "e") && strlen(json_get_str(v, "e")) == 0);
    CHECK(v && json_get_str(v, "") && json_get_str(v, "")[0] == '\0');
    json_free(v);

    v = parse("{\"a\":1,\"a\":2}");
    CHECK(json_get_num(v, "a", &n) == 0 && n == 2);
    json_free(v);

    CHECK(rejects(""));
    CHECK(rejects("{"));
    CHECK(rejects("{\"a\":}"));
    CHECK(rejects("{\"a\":1,}"));
    CHECK(rejects("[1 2]"));
    CHECK(rejects("{\"a\":1} x"));
    CHECK(rejects("{'a':1}"));
    CHECK(rejects("\"unterminated"));
    CHECK(rejects("\"bad \\x escape\""));
    CHECK(rejects("\"nul \\u0000\""));
    CHECK(rejects("\"lone \\ud83d\""));
    CHECK(rejects("\"tab\tinside\""));
    CHECK(rejects("01"));
    CHECK(rejects("1."));
    CHECK(rejects("-"));
    CHECK(rejects("1e999"));
    CHECK(rejects("tru"));
    CHECK(rejects("nulll"));

    char deep[200];
    memset(deep, '[', 100);
    memset(deep + 100, ']', 100);
    CHECK(json_parse(deep, sizeof deep, NULL, 0) == NULL);
    v = json_parse(deep + 80, 40, NULL, 0);
    CHECK(v != NULL);
    json_free(v);

    /* parse stops at len even without a terminator */
    v = json_parse("[1]garbage", 3, NULL, 0);
    CHECK(v && v->len == 1);
    json_free(v);

    sbuf b;
    sb_init(&b);
    sb_putc(&b, '{');
    json_key(&b, "t");
    json_str(&b, "line\n\"q\"\x01");
    sb_putc(&b, ',');
    json_key(&b, "n");
    json_num(&b, 12.5);
    sb_putc(&b, ',');
    json_key(&b, "inf");
    json_num(&b, INFINITY);
    sb_putc(&b, '}');
    CHECK(strcmp(b.buf, "{\"t\":\"line\\n\\\"q\\\"\\u0001\",\"n\":12.5,\"inf\":null}") == 0);
    v = parse(b.buf);
    CHECK(v && strcmp(json_get_str(v, "t"), "line\n\"q\"\x01") == 0);
    json_free(v);
    sb_free(&b);
}
