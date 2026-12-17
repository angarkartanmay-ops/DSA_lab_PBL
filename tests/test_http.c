#include "test.h"

#include <string.h>

#include "http.h"

static long parse(const char *s, http_request *r)
{
    return http_parse(s, strlen(s), r);
}

static int safe(const char *p, const char *want)
{
    char out[256];
    if (http_safe_path(p, out, sizeof out) != 0)
        return want == NULL;
    return want && strcmp(out, want) == 0;
}

void test_http(void)
{
    http_request r;
    const char *ok = "POST /api/incidents?x=1 HTTP/1.1\r\nHost: a\r\n"
                     "content-length: 5\r\n\r\nhello";
    CHECK(parse(ok, &r) == (long)strlen(ok));
    CHECK(strcmp(r.method, "POST") == 0);
    CHECK(strcmp(r.path, "/api/incidents") == 0);
    CHECK(strcmp(r.query, "x=1") == 0);
    CHECK(r.body_len == 5 && memcmp(r.body, "hello", 5) == 0);

    /* truncated: header incomplete, body incomplete */
    CHECK(parse("GET / HTTP/1.1\r\nHost: a\r\n", &r) == 0);
    CHECK(parse("POST /api/x HTTP/1.1\r\nContent-Length: 10\r\n\r\nabc", &r) == 0);

    CHECK(parse("GET / HTTP/1.1\r\n\r\n", &r) > 0);
    CHECK(parse("GARBAGE\r\n\r\n", &r) == -400);
    CHECK(parse("get / HTTP/1.1\r\n\r\n", &r) == -400);
    CHECK(parse("GET noslash HTTP/1.1\r\n\r\n", &r) == -400);
    CHECK(parse("GET / HTTP/2.0\r\n\r\n", &r) == -400);
    CHECK(parse("GET / HTTP/1.9\r\n\r\n", &r) == -505);
    CHECK(parse("GET / HTTP/1.1\r\nNoColonHere\r\n\r\n", &r) == -400);
    CHECK(parse("POST / HTTP/1.1\r\nContent-Length: abc\r\n\r\n", &r) == -400);
    CHECK(parse("POST / HTTP/1.1\r\nContent-Length: -1\r\n\r\n", &r) == -400);
    CHECK(parse("POST / HTTP/1.1\r\nContent-Length: 99999999999999999999\r\n\r\n", &r) == -413);
    CHECK(parse("POST / HTTP/1.1\r\nContent-Length: 70000\r\n\r\n", &r) == -413);
    CHECK(parse("POST / HTTP/1.1\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\n", &r) == -400);
    CHECK(parse("POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n", &r) == -501);

    static char big[HTTP_MAX_HEADER + 64];
    memset(big, 'a', sizeof big - 1);
    big[sizeof big - 1] = '\0';
    memcpy(big, "GET /", 5);
    CHECK(http_parse(big, strlen(big), &r) == -431);

    char longtarget[700] = "GET /";
    memset(longtarget + 5, 'a', 600);
    strcpy(longtarget + 605, " HTTP/1.1\r\n\r\n");
    CHECK(parse(longtarget, &r) == -414);

    const char nul[] = "GET /\0x HTTP/1.1\r\n\r\n";
    CHECK(http_parse(nul, sizeof nul - 1, &r) == -400);

    CHECK(safe("/", "index.html"));
    CHECK(safe("/app.js", "app.js"));
    CHECK(safe("/icons/map.svg", "icons/map.svg"));
    CHECK(safe("/../etc/passwd", NULL));
    CHECK(safe("/%2e%2e/etc/passwd", NULL));
    CHECK(safe("/a/../../x", NULL));
    CHECK(safe("/.env", NULL));
    CHECK(safe("//etc/passwd", NULL));
    CHECK(safe("/a%00.html", NULL));
    CHECK(safe("/a%2fb", "a/b"));
    CHECK(safe("/a\\b", NULL));
    CHECK(safe("/dir/", NULL));
    CHECK(safe("/%zz", NULL));

    char v[64];
    CHECK(http_query_param("sizes=1000&mode=full", "mode", v, sizeof v) == 0 &&
          strcmp(v, "full") == 0);
    CHECK(http_query_param("max=5%2C6", "max", v, sizeof v) == 0 && strcmp(v, "5,6") == 0);
    CHECK(http_query_param("maxx=1", "max", v, sizeof v) == -1);
    CHECK(http_query_param("", "max", v, sizeof v) == -1);
}
