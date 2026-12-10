; One induction step for chatFreshness.record. PostgreSQL revisions are positive int4.
(set-logic QF_LIA)
(declare-const known Bool)
(declare-const old-revision Int)
(declare-const old-deleted Bool)
(declare-const revision Int)
(declare-const deleted Bool)
(assert (and (<= 1 revision 2147483647) (<= 1 old-revision 2147483647)))

; The accept/remove guard and the two possible writes in freshness.ts.
(define-fun accept () Bool
  (not (and known (or (< revision old-revision)
                      (and (= revision old-revision) old-deleted (not deleted))))))
(define-fun next-revision () Int (ite accept revision old-revision))
(define-fun next-deleted () Bool (ite accept deleted old-deleted))

; The specification gives a deletion higher priority than a snapshot at the same revision.
(define-fun rank ((r Int) (d Bool)) Int (+ (* 2 r) (ite d 1 0)))
(define-fun prior () Int (ite known (rank old-revision old-deleted) (- 1)))
(define-fun incoming () Int (rank revision deleted))
(assert (or (distinct accept (>= incoming prior))
            (distinct (rank next-revision next-deleted) (ite (> prior incoming) prior incoming))))
(check-sat)
