PRINT HEX$(255); OCT$(8); FIX(-2.7); INT(-2.7); SGN(-3); SQR(16); EXP(1); LOG(10)
PRINT 17 MOD 5; 17 \ 5; 5 AND 3; 5 EQV 3; 5 IMP 3; NOT 5
PRINT CINT(3.5); CLNG(-3.5); CSNG(1 / 3); CDBL(1.5)
PRINT PEN(0); STICK(0); STRIG(0); PLAY(0)
PRINT TIMER > 0; LEN(DATE$); LEN(TIME$)
a$ = INPUT$(0)
PRINT MKI$(16961); CVI("AB"); LEN(MKD$(1)); LEN(MKL$(1)); LEN(MKS$(1))
PRINT UCASE$("aBc"); LCASE$("aBc"); LTRIM$("  x"); RTRIM$("x  "); "|"; SPACE$(2); "|"; STRING$(3, 42)
x$ = "abcdef": MID$(x$, 2, 2) = "ZZZZ": PRINT x$; MID$(x$, 3); LEFT$(x$, 2); RIGHT$(x$, 2); INSTR(x$, "d")
KEY OFF: KEY ON
PRINT "end"
STOP
PRINT "no"
