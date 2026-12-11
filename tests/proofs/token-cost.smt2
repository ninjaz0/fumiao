; tokenCost accepts a nonnegative price per million with at most six decimal
; places. Write it as a whole part and a fraction padded to six places.
(set-logic QF_NIA)
(declare-const whole Int)
(declare-const micros Int)
(declare-const first Int)
(declare-const second Int)
(assert (and (>= whole 0) (<= 0 micros 999999) (>= first 0) (>= second 0)))

; The SDK parser pads to twelve places. The platform divides that integer
; price by a million before multiplying by the number of tokens.
(define-fun price-units () Int (+ (* whole 1000000000000) (* micros 1000000)))
(define-fun charge ((tokens Int)) Int (* tokens (div price-units 1000000)))

; Each invoice conserves the exact rational charge, including the smallest
; unit. Splitting a usage report cannot change the total.
(assert (or
  (distinct (* 1000000 (charge first)) (* first price-units))
  (distinct (charge (+ first second)) (+ (charge first) (charge second)))
  (and (> first 0) (> price-units 0) (<= (charge first) 0))))
(check-sat)
