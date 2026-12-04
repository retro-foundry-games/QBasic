SCREEN 9
box$ = "U20 R20 D20 L20"
n% = 35: a% = 30
DRAW "BM100,100 X" + VARPTR$(box$)
DRAW "BM200,100 U=" + VARPTR$(n%) + "R=" + VARPTR$(n%) + "TA=" + VARPTR$(a%) + "U40 X" + VARPTR$(box$) + "TA0"
DRAW "BM300,100 C12 S=" + VARPTR$(a%) + "R10 S4 BM+=" + VARPTR$(n%) + ",=" + VARPTR$(a%) + "R5"
DO: LOOP
