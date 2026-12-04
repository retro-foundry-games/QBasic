DEF FNsq (x) = x * x
DEF FNm$ (a$, n)
  FNm$ = LEFT$(a$, n)
END DEF
y = 3
PRINT FNsq(y); FNsq(FNsq(2)); FNm$("hello", 2)
