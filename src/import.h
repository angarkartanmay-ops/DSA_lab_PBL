#ifndef IMPORT_H
#define IMPORT_H

#include "registry.h"

#define IMPORT_ERRORS_MAX 50
#define IMPORT_ROWS_MAX 2000

typedef struct {
    int line;          /* line of the file the row starts on */
    char name[64];     /* what the row says, cut if long */
    char why[200];
} import_error;

typedef struct {
    int rows, added;
    import_error errors[IMPORT_ERRORS_MAX];
    int failed;        /* may be more than errors holds */
} import_result;

/* Adds a student per row of CSV text. The first row names the columns, in any
 * order: name and year are required, program too when the catalog has
 * programs; id, section and passed are optional and other columns are ignored,
 * so a file written by "Export data" can be read back. Commas, semicolons and
 * tabs separate cells. A row that breaks a rule is reported and skipped.
 * With dry_run the same checks run and nothing is kept.
 * R_OK, or R_INVALID with r->detail set when the file itself is unusable. */
int import_students(registry *r, const char *csv, int dry_run, import_result *out);

#endif
