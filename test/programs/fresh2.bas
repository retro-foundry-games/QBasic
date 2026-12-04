TYPE Pt
  x AS INTEGER
  y AS SINGLE
  label AS STRING * 4
END TYPE
TYPE Segm
  a AS Pt
  b AS Pt
END TYPE
DIM p(2) AS Pt, s AS Segm
p(1).x = 3: p(1).y = 1.5: p(1).label = "abcdef"
p(2).x = p(1).x * 2
s.a.x = 9
s.b.y = s.a.x / 4
PRINT p(1).x; p(1).y; p(1).label; "|"; p(2).x
PRINT s.a.x; s.b.y; LEN(s); LEN(p(1))
CONST MAX = 5, NAME2$ = "nm", HALF = MAX / 2
PRINT MAX; NAME2$; HALF
total.sum = 12
PRINT total.sum
FOR i = 10 TO 1 STEP -3: PRINT i;: NEXT: PRINT i
q$ = "": FOR i% = 65 TO 70: q$ = q$ + CHR$(i%): NEXT
PRINT q$, LEN(q$), INSTR(q$, "CD")
PRINT STRING$(3, "xy"); SPACE$(2); "."
w% = 0
WHILE w% < 100
  w% = w% + 7
WEND
PRINT w%
ON 2 GOTO 10, 20, 30
10 PRINT "10"
20 PRINT "20"
30 PRINT "30"
ON 0 GOSUB 10
PRINT 1 < 2 AND 2 < 3 OR NOT -1
PRINT 2 ^ 3 ^ 2; -2 ^ 2; (-8) ^ 2; 10 - 3 - 2; 100 / 10 / 5; 7 MOD 4 * 2
PRINT 1234567.5; -.000123; 100 * 100!; 1! / 3!; 12.5#; 6.02E+23; 1.5D+100
IF x = 0 THEN PRINT "zero": PRINT "still" ELSE PRINT "nz"
IF x THEN
ELSE
  PRINT "else only"
END IF
k = 5
IF k = 1 THEN PRINT 1 ELSE IF k = 5 THEN PRINT 5 ELSE PRINT 9
