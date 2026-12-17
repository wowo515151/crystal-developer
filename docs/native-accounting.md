# Native accounting arithmetic

The optional native constructors are `new FinancialArithmetic()`,
`new RationalArithmetic()`, and `new EconomicsEngine(contracts)`. Existing
constructors accepting Decimal.js and Fraction.js remain supported. The
application bootstrap continues to select its existing constructors.

Financial operations use integer ratios and round each result to 80
significant digits, with half-even ties. Explicit currency display rounding
is separate. Decimal strings are bounded, nonfinite inputs are rejected, and
the exponent and operation limits remain in force. A physical number enters
only through the explicit bounded physical conversion.

Rational operations reduce exact integer ratios, retain the 40-digit
component bound and operation budget, and reject tokens issued by another
arithmetic request. The native path is basic arithmetic, not a scientific
solver or a source of measured prices or yields.

The candidate received static review and syntax checks. The focused local
test was refused by native approval review and did not execute. Its presence
does not establish a passing runtime test. Full flow evaluation still needs
the generated contract validators and separate qualification. No browser,
full workbench, or Pages result is established by this change.
