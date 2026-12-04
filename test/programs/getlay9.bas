SCREEN 9
DIM a%(60)
LINE (0, 0)-(12, 4), 1
PSET (3, 0), 2
LINE (2, 2)-(12, 2), 13
GET (0, 0)-(12, 3), a%
FOR i = 0 TO 30: PRINT a%(i);: NEXT
PRINT
