FOR i = 0 TO 1 STEP .1: PRINT i; : NEXT: PRINT
n% = 0
WHILE n% < 3
  n% = n% + 1
  IF n% = 1 THEN
    PRINT "one"
  ELSEIF n% = 2 THEN
    PRINT "two"
  ELSE
    PRINT "other"
  END IF
WEND
FOR k% = 1 TO 7
  SELECT CASE k%
    CASE 1, 2
      PRINT "low"
    CASE 3 TO 4
      PRINT "mid"
    CASE IS > 6
      PRINT "high"
    CASE ELSE
      PRINT "else"
  END SELECT
NEXT k%
IF 1 > 2 THEN PRINT "a" ELSE PRINT "b": PRINT "c"
IF 2 > 1 THEN PRINT "d" ELSE PRINT "e"
x = 3: IF x THEN 10 ELSE 20
10 PRINT "ten": GOTO 30
20 PRINT "twenty"
30 DO
 x = x - 1
 IF x = 0 THEN EXIT DO
LOOP UNTIL x < -5
PRINT x
DIM a(5) AS INTEGER, m(2, 3)
FOR i% = 0 TO 5: a(i%) = i% * i%: NEXT
FOR i% = 0 TO 5: PRINT a(i%); : NEXT: PRINT
m(2, 3) = 7: m(1, 1) = 2: PRINT m(2, 3) + m(1, 1); UBOUND(m, 2)
READ p$, q, r$
PRINT p$; q; r$
DATA hello world , 4.5, "a,b"
