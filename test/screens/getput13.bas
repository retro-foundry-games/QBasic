SCREEN 13
DIM a%(500)
FOR i = 0 TO 20: LINE (i, 0)-(i, 20), i * 9: NEXT
GET (0, 0)-(20, 20), a%
PUT (100, 100), a%, PSET
PUT (130, 100), a%, PRESET
DO: LOOP
