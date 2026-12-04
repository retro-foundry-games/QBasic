TYPE r
  n AS INTEGER
  s AS STRING * 3
END TYPE
DIM a AS r, b(2) AS r
a.n = 4: a.s = "xy"
b(1) = a
a.n = 9
PRINT b(1).n; b(1).s; "|"
SWAP b(1), a
PRINT a.n; b(1).n
PRINT SPC(2); CHR$(65); ASC("a")
