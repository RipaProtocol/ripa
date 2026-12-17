// The Ripa mark: three bands of a river between its banks. The same three paths as public/brand/ripa-dark.svg and
// ripa-light.svg, cropped to the shape, and coloured by the theme (ice white, mint and grey on dark; near-black, deep
// mint and grey on light), so it changes with the theme switch without loading a second file.
export function Logo({ id, className = "mark" }: { id?: string; className?: string }) {
  return (
    <svg id={id} className={className} viewBox="36 26 558 348" role="img" aria-label="Ripa" focusable="false">
      <path className="m-a" d="M 93 258 L 197 162 C 223 137 251 125 283 125 L 331 125 C 348 125 362 116 375 103 L 426 53 C 439 40 455 33 471 33 L 587 33 L 487 132 C 474 145 456 153 438 153 L 264 153 C 235 153 215 164 192 183 L 99 267 Q 94 271 90 268 Q 88 264 93 258 Z" />
      <path className="m-b" d="M 46 353 L 193 241 C 213 226 237 219 260 219 L 392 219 C 407 219 418 214 430 203 L 460 174 C 471 163 484 157 496 157 L 550 157 L 475 229 C 464 240 450 246 436 246 L 235 246 C 214 246 197 256 179 269 L 53 362 Q 46 367 43 363 Q 40 359 46 353 Z" />
      <path className="m-c" d="M 96 355 L 179 312 C 202 301 222 296 240 296 L 395 296 C 410 296 421 290 433 278 L 448 264 C 458 256 468 253 480 253 L 515 253 L 451 315 C 441 325 430 330 416 330 L 183 330 C 160 330 135 343 103 362 Q 96 366 92 363 Q 90 360 96 355 Z" />
    </svg>
  );
}
