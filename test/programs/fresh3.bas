OPTION BASE 1
DIM v(5) AS DOUBLE
FOR i = 1 TO 5: v(i) = 1 / i: NEXT
PRINT LBOUND(v); UBOUND(v)
FOR i = 1 TO 5: PRINT USING "#.####  "; v(i);: NEXT
PRINT
PRINT USING "Item: \    \ costs $$##.## each"; "Widgets"; 3.5
PRINT USING "###,"; 12; 3
PRINT USING "##^^^^"; -.0005
PRINT USING ".##"; .5; 5
RESTORE two
READ a$, b
PRINT a$; b
one: DATA first, 1
two: DATA second, 2
x& = 70000
PRINT x& \ 3; x& MOD 3; x& * 2
PRINT VAL("-3.5xyz") + VAL(" . 5"); VAL("1,000")
PRINT STR$(1.5#); STR$(.25); STR$(-1E+20)
IF "abc" < "abd" THEN PRINT "lt"
PRINT "A" + CHR$(34) + "B"
DEFSTR S
s = "str": PRINT s; LEN(s)
DEFLNG L
l = 2000000000: PRINT l
PRINT 100000 * 100000
PRINT 3 / 0
