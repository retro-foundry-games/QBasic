PRINT "x"
a$ = INKEY$
PRINT LEN(a$)
IF LEN(a$) THEN PRINT ASC(a$); LEN(a$)
b$ = INKEY$
PRINT LEN(b$)
