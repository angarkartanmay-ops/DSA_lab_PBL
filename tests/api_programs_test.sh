#!/bin/bash
# Programs, semesters and choose-one rows over HTTP. Start the server with
#   ./build/courseflow --data tests/data/programs.txt
# then: ./tests/api_programs_test.sh [base-url]
BASE=${1:-http://127.0.0.1:8110}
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

post() {
    curl -s -w ' %{http_code}' -X POST -H 'Content-Type: application/json' --data-binary "$2" "$BASE$1"
}

status() { awk '{print $NF}'; }
has() { grep -q -- "$1" && echo yes || echo no; }
count() { grep -o '"code"' | wc -l | tr -d ' '; }

curl -s -X POST "$BASE/api/reset" > /dev/null
programs=$(curl -s "$BASE/api/programs")
expect yes "$(echo "$programs" | has '"code":"CS","name":"Computer Science","stream":"Computer stream","scheme":"2025","students":2,"credits":22')" "program"
expect yes "$(echo "$programs" | has '"no":2,"credits":3,"title":"Science choice I","options":\["ES113A","ES113B"\]')" "choose-one row"
expect 3 "$(curl -s "$BASE/api/courses?program=ME" | count)" "courses of a program"
expect 3 "$(curl -s "$BASE/api/courses?semester=2" | count)" "courses of a semester"
expect 422 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/courses?program=XX")" "unknown program filter"
expect 422 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/courses?semester=9")" "bad semester filter"
expect yes "$(curl -s "$BASE/api/courses/MA111" | has '"semester":1,"ltp":\[3,1,0\].*"programs":\["CS","ME"\]')" "course detail"

expect yes "$(post /api/register '{"student":"1RV26CS001","course":"ME114"}' | has '"reason":"program".* 422')" "other program"
expect yes "$(post /api/register '{"student":"1RV26CS001","course":"ES113B"}' | has 'already has ES113A.*"reason":"choice".* 409')" "second choice"
expect yes "$(post /api/register '{"student":"1RV26CS001","course":"MA121"}' | has '"reason":"semester".* 422')" "wrong semester"
expect yes "$(post /api/register '{"student":"1RV25CS001","course":"CS233"}' | has '"status":"enrolled"')" "own semester"

expect 422 "$(post /api/students '{"name":"X","year":1}' | status)" "program required"
expect 422 "$(post /api/students '{"name":"X","year":1,"program":"ZZ"}' | status)" "unknown program"
added=$(post /api/students '{"name":"New Student","year":1,"program":"ME"}')
expect yes "$(echo "$added" | has '"id":"1RV26ME002".*"program":"ME","programName":"Mechanical","semester":1')" "automatic id"
expect yes "$(echo "$added" | has '"nextSemester":2')" "next semester"
expect 422 "$(post /api/students/1RV26ME002/plan '{"action":"place","course":"ME114","term":1}' | status)" "plan in the wrong semester"
expect 200 "$(post /api/students/1RV26ME002/plan '{"action":"auto","maxCredits":22}' | status)" "auto plan"
expect 201 "$(post /api/courses '{"code":"CS150ABC","title":"Open","credits":0,"capacity":5,"days":"F","start":17,"hours":1,"semester":1}' | status)" "long course code"
expect 422 "$(post /api/courses '{"code":"CS151","title":"Open","credits":1,"capacity":5,"days":"F","start":17,"hours":1,"semester":9}' | status)" "bad semester"
expect yes "$(curl -s "$BASE/api/export/students.csv" | has '^1RV26CS001,Asha,1,CS,1,7,')" "students export"

curl -s -X POST "$BASE/api/reset" > /dev/null
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
