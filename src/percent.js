/** a rate typed in percent with at most two decimals: 1.1 yes, 1.123 no. Compared with a little room, as 1.1 × 100 is
    110.00000000000001 to a computer: compared exactly, 573 of the 5,001 rates from 0 to 50% were refused (รล-07) */
export const twoDecimals = (n) => Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
