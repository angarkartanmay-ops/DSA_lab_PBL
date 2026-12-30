#ifndef EXPORT_H
#define EXPORT_H

#include "json.h"
#include "registry.h"

/* Everything the department might want to take elsewhere. The CSV files open
 * directly in a spreadsheet (UTF-8 with a byte order mark, CRLF rows); the
 * JSON file holds the whole current state. Removed students are left out. */

/* One CSV field: quoted when needed, and given a leading ' when a spreadsheet
 * would otherwise run it as a formula. */
void csv_field(sbuf *b, const char *s);

/* who lists the n students to write, see roster_select. */
void export_students_csv(sbuf *b, const registry *r, const int *who, int n);
/* Class lists: by program, year and section, with roll numbers by name. */
void export_sections_csv(sbuf *b, const registry *r, const int *who, int n);
void export_registrations_csv(sbuf *b, const registry *r, const int *who, int n);
void export_courses_csv(sbuf *b, const registry *r);
void export_json(sbuf *b, const registry *r);

#endif
