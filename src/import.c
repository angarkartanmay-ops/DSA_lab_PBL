#include "import.h"

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

#include "roster.h"

#define COLUMNS_MAX 40

enum { COL_ID, COL_NAME, COL_YEAR, COL_PROGRAM, COL_SECTION, COL_PASSED, COL_COUNT };

static char *trim(char *s)
{
    while (*s == ' ' || *s == '\t')
        s++;
    size_t n = strlen(s);
    while (n && (s[n - 1] == ' ' || s[n - 1] == '\t'))
        s[--n] = '\0';
    /* the exports put ' before a cell that a spreadsheet would run as a formula */
    if (s[0] == '\'' && s[1] && strchr("=+-@", s[1]))
        s++;
    return s;
}

/* Splits the next record in place. Quoted cells may hold separators, line
 * breaks and doubled quotes. Cells past COLUMNS_MAX are dropped. Returns the
 * number of cells, 0 at the end of the text. */
static int record(char **text, char sep, char **cells, int *line)
{
    char *in = *text, *out = in;
    int n = 0, more = 1;
    if (!*in)
        return 0;
    while (more) {
        char *start = out;
        int quoted = 0;
        for (; *in; in++) {
            if (*in == '\n')
                ++*line;
            if (quoted) {
                if (*in != '"')
                    *out++ = *in;
                else if (in[1] == '"')
                    *out++ = *in++;
                else
                    quoted = 0;
            } else if (*in == '"' && out == start) {
                quoted = 1;
            } else if (*in == sep || *in == '\n' || *in == '\r') {
                break;
            } else {
                *out++ = *in;
            }
        }
        more = *in == sep;
        if (*in == '\r' && in[1] == '\n') {
            in++;
            ++*line;
        } else if (*in == '\r') {
            ++*line;
        }
        if (*in)
            in++;
        *out++ = '\0';   /* never past in: every cell ends with a separator */
        if (n < COLUMNS_MAX)
            cells[n++] = trim(start);
    }
    *text = in;
    return n;
}

static int column(const char *title)
{
    static const struct { const char *title; int col; } names[] = {
        { "id", COL_ID }, { "usn", COL_ID }, { "student id", COL_ID }, { "name", COL_NAME },
        { "student name", COL_NAME }, { "year", COL_YEAR }, { "program", COL_PROGRAM }, { "branch", COL_PROGRAM },
        { "section", COL_SECTION }, { "passed", COL_PASSED }, { "completed", COL_PASSED },
    };
    for (size_t i = 0; i < sizeof names / sizeof names[0]; i++)
        if (strcasecmp(title, names[i].title) == 0)
            return names[i].col;
    return -1;
}

static char separator(const char *text)
{
    int commas = 0, semis = 0, tabs = 0;
    for (; *text && *text != '\n' && *text != '\r'; text++) {
        commas += *text == ',';
        semis += *text == ';';
        tabs += *text == '\t';
    }
    return tabs > commas && tabs > semis ? '\t' : semis > commas ? ';' : ',';
}

/* Adds one row. R_OK, or a code with r->detail or why saying what is wrong. */
static int add_row(registry *r, char *const *cell, int *passed, char *why, size_t len)
{
    char *end, code[16];
    int program = -1, section = 0, n = 0;
    long year = strtol(cell[COL_YEAR], &end, 10);
    r->detail[0] = why[0] = '\0';
    if (end == cell[COL_YEAR] || *end || year < 1 || year > 4) {
        snprintf(why, len, "year must be 1 to 4");
        return R_INVALID;
    }
    if (*cell[COL_PROGRAM]) {
        snprintf(code, sizeof code, "%s", cell[COL_PROGRAM]);
        for (char *p = code; *p; p++)
            *p = (char)toupper((unsigned char)*p);
        program = strlen(cell[COL_PROGRAM]) < sizeof code ? registry_program(r, code) : -1;
    }
    if (r->np ? program < 0 : *cell[COL_PROGRAM] != '\0') {
        snprintf(why, len, "\"%.40s\" is not the code of a listed program", cell[COL_PROGRAM]);
        return R_INVALID;
    }
    const char *sec = cell[COL_SECTION];
    if (*sec) {
        if (!isalpha((unsigned char)sec[0]) || sec[1]) {
            snprintf(why, len, "section must be one letter from A to Z");
            return R_INVALID;
        }
        section = toupper((unsigned char)sec[0]) - 'A' + 1;
    }
    for (char *tok = strtok(cell[COL_PASSED], " ,;"); tok; tok = strtok(NULL, " ,;")) {
        int c = registry_course(r, tok);
        if (c < 0) {
            snprintf(why, len, "\"%.40s\" in passed is not a course of the catalog", tok);
            return R_NO_COURSE;
        }
        int seen = 0;
        for (int i = 0; i < n; i++)
            seen |= passed[i] == c;
        if (!seen)
            passed[n++] = c;
    }
    int s, rc = registry_add_student(r, cell[COL_ID], cell[COL_NAME], (int)year, program, passed, n, &s);
    if (rc == R_OK)
        r->s[s].section = section;
    else
        snprintf(why, len, "%s", r->detail[0] ? r->detail : registry_strerror(rc));
    return rc;
}

int import_students(registry *r, const char *csv, int dry_run, import_result *out)
{
    memset(out, 0, sizeof *out);
    r->detail[0] = '\0';
    if (strncmp(csv, "\xEF\xBB\xBF", 3) == 0)
        csv += 3;
    size_t len = strlen(csv);
    char *copy = malloc(len + 2);   /* room for the last cell's terminator */
    int *passed = malloc((size_t)(r->nc ? r->nc : 1) * sizeof *passed);
    if (!copy || !passed) {
        free(copy);
        free(passed);
        return R_NOMEM;
    }
    memcpy(copy, csv, len + 1);
    copy[len + 1] = '\0';

    char *text = copy, *cells[COLUMNS_MAX], sep = separator(copy), empty[1] = "";
    int at[COL_COUNT], line = 1, rc = R_OK, before = r->ns;
    for (int i = 0; i < COL_COUNT; i++)
        at[i] = -1;
    int n = record(&text, sep, cells, &line);
    for (int i = 0; i < n; i++) {
        int c = column(cells[i]);
        if (c >= 0 && at[c] < 0)
            at[c] = i;
    }
    if (at[COL_NAME] < 0 || at[COL_YEAR] < 0 || (r->np && at[COL_PROGRAM] < 0)) {
        snprintf(r->detail, sizeof r->detail, "the first row must name the columns, with at least name%s and year",
                 r->np ? ", program" : "");
        rc = R_INVALID;
    }
    r->quiet++;
    while (rc == R_OK) {
        int start = line;
        if ((n = record(&text, sep, cells, &line)) == 0)
            break;
        int blank = 1;
        for (int i = 0; i < n; i++)
            blank &= !*cells[i];
        if (blank)
            continue;
        if (++out->rows > IMPORT_ROWS_MAX) {
            snprintf(r->detail, sizeof r->detail, "a file can hold at most %d students", IMPORT_ROWS_MAX);
            rc = R_INVALID;
            break;
        }
        char *row[COL_COUNT], why[200];
        for (int i = 0; i < COL_COUNT; i++)
            row[i] = at[i] >= 0 && at[i] < n ? cells[at[i]] : empty;
        int code = add_row(r, row, passed, why, sizeof why);
        if (code == R_NOMEM) {
            rc = code;
        } else if (code == R_OK) {
            out->added++;
        } else if (out->failed++ < IMPORT_ERRORS_MAX) {
            import_error *e = &out->errors[out->failed - 1];
            e->line = start;
            size_t keep = strlen(row[COL_NAME]);
            if (keep >= sizeof e->name)
                for (keep = sizeof e->name - 1; keep && (row[COL_NAME][keep] & 0xC0) == 0x80;)
                    keep--;   /* do not cut a UTF-8 character in two */
            memcpy(e->name, row[COL_NAME], keep);
            e->name[keep] = '\0';
            snprintf(e->why, sizeof e->why, "%s", why);
        }
    }
    r->quiet--;
    if (dry_run || rc != R_OK)   /* a file is never half imported because of an error */
        while (r->ns > before)
            registry_pop_student(r);
    else if (out->added)
        registry_log(r, "student", "%d student%s imported from a file", out->added, out->added == 1 ? "" : "s");
    if (rc == R_OK)
        r->detail[0] = '\0';
    free(copy);
    free(passed);
    return rc;
}
