(set-logic ALL)
(declare-datatype Chat ((unseen) (watermark (revision Int) (deleted Bool))))
(define-fun accept ((old Chat) (r Int) (d Bool)) Bool
  (or (= old unseen) (> r (revision old))
      (and (= r (revision old)) (or d (not (deleted old))))))
(define-fun record ((old Chat) (r Int) (d Bool)) Chat
  (ite (accept old r d) (watermark r d) old))
(define-fun rank ((c Chat)) Int
  (ite (= c unseen) (- 1) (+ (* 2 (revision c)) (ite (deleted c) 1 0))))

; Symbolic obligations
(declare-const old Chat)
(declare-const r Int)
(declare-const d Bool)
(assert (and (<= 1 r 2147483647) (or (= old unseen) (<= 1 (revision old) 2147483647))))
(define-fun incoming () Int (rank (watermark r d)))
(check-sat)
(assert (or (distinct (accept old r d) (>= incoming (rank old)))
            (distinct (rank (record old r d)) (ite (> (rank old) incoming) (rank old) incoming))))
(check-sat)
