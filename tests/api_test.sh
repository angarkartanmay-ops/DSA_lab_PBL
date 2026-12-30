#!/bin/bash
# Exercises the HTTP API against a running server: ./tests/api_test.sh [base-url]
# The server must use the test catalog:
#   ./build/courseflow --data tests/data/department.txt
# tests/api_programs_test.sh covers programs with tests/data/programs.txt.
# Resets the term first. JSON bodies stay in single quotes (macOS bash 3.2
# mishandles escaped quotes inside "$( )").
BASE=${1:-http://127.0.0.1:8110}
HOST=$(echo "$BASE" | sed -E 's#https?://([^:/]+).*#\1#')
PORT=$(echo "$BASE" | sed -E 's#.*:([0-9]+).*#\1#')
pass=0
fail=0

expect() {
    if [ "$1" = "$2" ]; then
        pass=$((pass + 1))
    else
        fail=$((fail + 1))
        echo "FAIL $3: want $1, got $2"
    fi
}

code() {
    if [ -n "$3" ]; then
        curl -s -o /dev/null -w '%{http_code}' -X "$1" -H 'Content-Type: application/json' --data-binary "$3" "$BASE$2"
    else
        curl -s -o /dev/null -w '%{http_code}' -X "$1" "$BASE$2"
    fi
}

body() {
    curl -s -X "$1" -H 'Content-Type: application/json' --data-binary "$3" "$BASE$2"
}

field() {
    sed -E "s/.*\"$1\":(\"[^\"]*\"|[^,}]*).*/\1/" | tr -d '"'
}

# some netcats need -N to close their sending side at end of input
HALF=$(nc -h 2>&1 | grep -qE '[[:space:]]-N[[:space:]]' && echo -N)

raw() {
    printf "$1" | nc $HALF -w 5 "$HOST" "$PORT" | head -1 | awk '{print $2}'
}

with_header() {
    curl -s -o /dev/null -w '%{http_code}' -X "$1" -H "$3" "$BASE$2"
}

expect 200 "$(code POST /api/reset)" "reset"
expect 200 "$(code GET /api/courses)" "catalog"
expect 26 "$(body GET /api/courses | grep -o '"code"' | wc -l | tr -d ' ')" "26 courses"
expect 6 "$(body GET '/api/courses?dept=CS&year=3' | grep -o '"code"' | wc -l | tr -d ' ')" "CS 300 level"
expect 3 "$(body GET '/api/courses?q=data' | grep -o '"code"' | wc -l | tr -d ' ')" "search data"
expect 422 "$(code GET '/api/courses?year=9')" "bad year"
expect 200 "$(code GET /api/courses/CS301)" "course detail"
expect 404 "$(code GET /api/courses/XX999)" "unknown course"
expect 200 "$(code GET /api/students)" "students"
expect 200 "$(code GET /api/students/23CS016)" "student profile"
expect 404 "$(code GET /api/students/99XX999)" "unknown student"
expect 200 "$(code GET /api/graph)" "graph"

# registration rules
expect enrolled "$(body POST /api/register '{"student":"24CS004","course":"MA101"}' | field status)" "enroll"
expect 409 "$(code POST /api/register '{"student":"24CS004","course":"MA101"}')" "enroll twice"
expect 409 "$(code POST /api/register '{"student":"23CS011","course":"CS101"}')" "already passed"
expect prereq "$(body POST /api/register '{"student":"23CS016","course":"CS201"}' | field reason)" "missing prerequisite"
expect 422 "$(code POST /api/register '{"student":"23CS016","course":"CS201"}')" "missing prerequisite code"
expect enrolled "$(body POST /api/register '{"student":"21CS036","course":"CS403"}' | field status)" "enroll CS403"
expect clash "$(body POST /api/register '{"student":"21CS036","course":"MA301"}' | field reason)" "timetable clash"
expect waitlisted "$(body POST /api/register '{"student":"22CS026","course":"CS301"}' | field status)" "full course waitlists"
expect 409 "$(code POST /api/register '{"student":"22CS026","course":"CS301"}')" "already waiting"
expect true "$(body POST /api/check '{"student":"24CS005","course":"MA102"}' | field ok)" "dry run"
expect 404 "$(code POST /api/register '{"student":"nobody","course":"CS101"}')" "unknown student"
expect 404 "$(code POST /api/register '{"student":"24CS001","course":"ZZ000"}')" "unknown course"
expect 400 "$(code POST /api/register '{"student":"24CS001",')" "truncated JSON"
expect 400 "$(code POST /api/register 'nope')" "not JSON"
expect 400 "$(code POST /api/register '[]')" "array body"

# drops and waitlist promotion
expect 22CS025 "$(body POST /api/drop '{"student":"22CS021","course":"CS301"}' | grep -o '"promoted":{"id":"[^"]*' | cut -d'"' -f6)" "drop promotes"
expect 409 "$(code POST /api/drop '{"student":"22CS021","course":"CS301"}')" "drop twice"
expect waitlist "$(body POST /api/drop '{"student":"21CS034","course":"CS402"}' | field left)" "leave waitlist"

# capacity
expect 422 "$(code POST /api/courses/CS402/capacity '{"capacity":1}')" "capacity below enrollment"
expect 422 "$(code POST /api/courses/CS402/capacity '{"capacity":"9"}')" "capacity string"
expect 200 "$(code POST /api/courses/MA301/capacity '{"capacity":5}')" "raise capacity"
expect 405 "$(code GET /api/courses/CS402/capacity)" "GET capacity"

# curriculum edits and undo
expect 422 "$(code POST /api/prereqs '{"course":"CS101","requires":"CS407","action":"add"}')" "cycle refused"
expect 422 "$(code POST /api/prereqs '{"course":"CS201","requires":"CS201","action":"add"}')" "self refused"
expect 409 "$(code POST /api/prereqs '{"course":"CS201","requires":"CS101","action":"add"}')" "duplicate edge"
expect 422 "$(code POST /api/prereqs '{"course":"CS201","requires":"CS101","action":"swap"}')" "bad action"
expect 200 "$(code POST /api/prereqs '{"course":"CS201","requires":"MA102","action":"remove"}')" "remove edge"
expect enrolled "$(body POST /api/register '{"student":"23CS016","course":"CS202"}' | field status)" "other course still fine"
expect 200 "$(code POST /api/undo)" "undo"
expect 409 "$(code POST /api/undo)" "nothing to undo"

# students: add, record, plan, remove
code POST /api/reset > /dev/null
expect 201 "$(code POST /api/students '{"name":"Neha Joshi","year":1}')" "add student"
expect 200 "$(code GET /api/students/24CS007)" "new student profile"
expect 409 "$(code POST /api/students '{"id":"24CS001","name":"X","year":1}')" "duplicate student"
expect 422 "$(code POST /api/students '{"name":"","year":1}')" "empty name"
expect 422 "$(code POST /api/students '{"name":"X","year":9}')" "bad year"
expect 422 "$(code POST /api/students '{"name":"X","year":2,"completed":["CS201"]}')" "record without prerequisite"
expect 404 "$(code POST /api/students '{"name":"X","year":2,"completed":["ZZ999"]}')" "unknown completed course"
expect 200 "$(code POST /api/students/24CS007/completed '{"course":"CS101","passed":true}')" "mark passed"
expect 422 "$(code POST /api/students/24CS007/completed '{"course":"CS301","passed":true}')" "pass without prerequisite"
expect 422 "$(code POST /api/students/24CS007/completed '{"course":"CS101"}')" "passed flag missing"
expect 422 "$(code POST /api/students/24CS007/plan '{"action":"place","course":"CS201","term":1}')" "plan without prerequisite"
expect 200 "$(code POST /api/students/24CS007/plan '{"action":"place","course":"MA102","term":1}')" "plan place"
expect 200 "$(code POST /api/students/24CS007/plan '{"action":"place","course":"CS201","term":2}')" "plan next term"
expect 422 "$(code POST /api/students/24CS007/plan '{"action":"remove","course":"MA102"}')" "remove needed course"
expect 422 "$(code POST /api/students/24CS007/plan '{"action":"place","course":"CS202","term":9}')" "term out of range"
expect 409 "$(code POST /api/students/24CS007/plan '{"action":"remove","course":"CS302"}')" "remove unplanned"
expect 200 "$(code POST /api/students/24CS007/plan '{"action":"auto","maxCredits":18}')" "auto plan"
expect 422 "$(code POST /api/students/24CS007/plan '{"action":"auto","maxCredits":40}')" "auto bad limit"
expect 422 "$(code POST /api/students/24CS007/plan '{"action":"dance"}')" "bad plan action"
expect 200 "$(code POST /api/students/24CS007/plan '{"action":"clear"}')" "clear plan"
expect 200 "$(code POST /api/students/24CS007/remove)" "remove student"
expect 404 "$(code GET /api/students/24CS007)" "removed student gone"
expect 405 "$(code GET /api/students/24CS001/plan)" "GET plan"
expect 404 "$(code POST /api/students/24CS001/fly)" "unknown student action"
expect 201 "$(code POST /api/courses '{"code":"CS408","title":"Cloud Computing","credits":3,"capacity":5,"days":"MW","start":14,"hours":1,"prereqs":["CS302"]}')" "add course"
expect 409 "$(code POST /api/courses '{"code":"CS408","title":"Again","credits":3,"capacity":5,"days":"MW","start":14,"hours":1}')" "duplicate course"
expect 422 "$(code POST /api/courses '{"code":"nope","title":"X","credits":3,"capacity":5,"days":"MW","start":14,"hours":1}')" "bad course code"
expect 404 "$(code POST /api/courses '{"code":"CS409","title":"X","credits":3,"capacity":5,"days":"MW","start":14,"hours":1,"prereqs":["ZZ999"]}')" "unknown prerequisite"
expect 404 "$(code GET /api/courses/CS409)" "refused course not created"
expect 200 "$(code GET /api/summary)" "summary"

# routes and methods
expect 405 "$(code GET /api/register)" "GET register"
expect 400 "$(code POST /api/courses)" "create course without body"
expect 405 "$(code POST /api/students/24CS001)" "POST student"
expect 405 "$(code DELETE /api/courses)" "DELETE"
expect 404 "$(code GET /api/nothing)" "unknown api"
expect 200 "$(code GET /api/log)" "log"
expect 422 "$(code GET '/api/benchmark?max=3')" "bad benchmark size"
expect true "$(body GET '/api/benchmark?max=4000' | grep -o '"agree":[a-z]*' | sort -u | cut -d: -f2)" "trie agrees with scan"
expect 200 "$(code GET /)" "index"

# HTTP edge cases
expect 404 "$(raw 'GET /../src/main.c HTTP/1.1\r\n\r\n')" "traversal"
expect 404 "$(raw 'GET /%%2e%%2e/Makefile HTTP/1.1\r\n\r\n')" "encoded traversal"
expect 404 "$(raw 'GET /index.html%%00.js HTTP/1.1\r\n\r\n')" "encoded NUL"
expect 400 "$(raw 'NONSENSE\r\n\r\n')" "garbage"
expect 505 "$(raw 'GET / HTTP/1.7\r\n\r\n')" "bad version"
expect 413 "$(raw 'POST /api/register HTTP/1.1\r\nContent-Length: 999999\r\n\r\n')" "body too large"
expect 501 "$(raw 'POST /api/register HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n')" "chunked"
expect 400 "$(raw 'POST /api/register HTTP/1.1\r\nContent-Length: 40\r\n\r\n{"stu')" "truncated body"
stalled=$( (printf 'GET /api/health HTTP/1.1\r\n'; sleep 4) | nc -w 6 "$HOST" "$PORT" | head -1 | awk '{print $2}')
expect 408 "$stalled" "stalled client"
hdr=$(head -c 9000 /dev/zero | tr '\0' 'a')
expect 431 "$(raw "GET / HTTP/1.1\r\nX-Big: $hdr\r\n\r\n")" "oversized header"
long=$(head -c 700 /dev/zero | tr '\0' 'a')
expect 414 "$(raw "GET /$long HTTP/1.1\r\n\r\n")" "long URI"
expect 200 "$(code GET /api/health)" "health after abuse"

expect 400 "$(raw 'POST /api/check HTTP/1.1\r\nContent-Length: 2 junk\r\n\r\n{}')" "junk after length"
expect 404 "$(code GET /fonts)" "directory is not a file"
expect font/woff2 "$(curl -s -o /dev/null -w '%{content_type}' "$BASE/fonts/anek-latin.woff2")" "font type"

# requests made by a browser for some other site
expect 403 "$(with_header POST /api/reset 'Origin: http://evil.example')" "cross-site reset"
expect 403 "$(with_header GET /api/students 'Host: evil.example')" "rebound host name"
expect 200 "$(with_header POST /api/reset "Origin: http://127.0.0.1:$PORT")" "own page may reset"

# a connection that sends nothing must not hold up the others
exec 3<>"/dev/tcp/$HOST/$PORT"
expect 200 "$(curl -s -m 2 -o /dev/null -w '%{http_code}' "$BASE/api/health")" "idle connection open"
exec 3<&- 3>&-

# exports
for f in students.csv courses.csv registrations.csv courseflow.json; do
    expect 200 "$(code GET /api/export/$f)" "export $f"
    ext=${f##*.}
    expect 1 "$(curl -s -D - -o /dev/null "$BASE/api/export/$f" | grep -c "filename=\"courseflow-.*\.$ext\"")" "$f downloads"
done
expect 25 "$(curl -s "$BASE/api/export/students.csv" | wc -l | tr -d ' ')" "header and 24 students"
expect 404 "$(code GET /api/export/passwords.csv)" "unknown export"
expect 405 "$(code POST /api/export/students.csv)" "POST export"

code POST /api/reset > /dev/null
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
