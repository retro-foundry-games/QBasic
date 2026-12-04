a$ = "Hello World"
PRINT MID$(a$, 7); MID$(a$, 20); LEFT$(a$, 0); "|"; INSTR(a$, "o"); INSTR(6, a$, "o"); INSTR(a$, "zz"); INSTR(a$, "")
MID$(a$, 1, 2) = "YZW": PRINT a$
PRINT UCASE$(a$) < LCASE$(a$); "abc" + "d" > "abcc"; SPACE$(3); "|"
DIM f AS STRING * 5
f = "ab": PRINT "["; f; "]"; LEN(f)
f = "abcdefgh": PRINT "["; f; "]"
PRINT LEN(CHR$(0)); ASC(MKI$(258)); CVI(MKI$(-5)); CVL(MKL$(123456)); CVS(MKS$(1.25)); CVD(MKD$(2.5#))
PRINT LTRIM$("  a  "); "|"; RTRIM$("  a  "); "|"; STRING$(3, 65)
SWAP a$, f$
PRINT a$; "/"; f$
CONST c = 10, d$ = "s"
PRINT c * 2; d$
