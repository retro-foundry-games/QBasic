SCREEN 1
DIM a%(200)
CIRCLE (20, 20), 15, 2
LINE (10, 10)-(30, 30), 3
GET (5, 5)-(36, 36), a%
PUT (50, 5), a%, PSET
PUT (90, 5), a%, PRESET
PUT (131, 7), a%
PUT (131, 7), a%
PUT (170, 5), a%, OR
LINE (210, 5)-(250, 40), 1, BF
PUT (214, 6), a%, AND
PUT (260, 5), a%, XOR
DIM b%(200)
GET (10, 10)-(22, 18), b%(3)
PUT (100, 100), b%(3), PSET
FOR i = 0 TO 5: x% = a%(i): LINE (i, 150)-(i, 199), x% AND 3: NEXT
DO: LOOP
