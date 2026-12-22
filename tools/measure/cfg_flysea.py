"""Configs for Flysea 240: side A = IMG_5434 (portrait, chart rotated), side B = IMG_5435 (landscape)."""
import json, os
base = os.path.dirname(os.path.abspath(__file__))

SIDE_A = """486 757 932 036 358 521 208 766 501 161 430 754
144 518 493 408 249 689 258 344 760 232 751 610
487 377 940 624 352 212 273 761 781 464 043 686
485 802 912 704 804 014 651 244 759 711 515 233
355 619 933 206 240 647 207 620 762 502 611 006
185 031 110 764 803 085 530 426 061 654 680 600
354 203 183 928 606 678 623 480 924 323 542 189
022 168 612 320 251 706 263 466 076 752 540 042
605 488 655 743 643 607 261 474 724 439 541 285
664 417 658 004 682 613 063 065 750 765 015 528"""
SIDE_B = """302 253 279 661 574 343 346 385 603 200 003 922
608 190 298 128 627 634 325 241 102 101 489 075
673 276 204 609 225 362 331 393 615 087 713 604
617 938 659 351 317 561 771 582 122 930 148 040
219 387 214 510 027 902 293 228 656 451 506 653
011 215 237 602 428 614 585 229 115 775 626 597
391 601 194 415 313 622 923 916 740 618 749 151
650 025 238 220 315 744 296 262 460 649 156 786
801 746 271 222 575 227 588 586 652 475 555 129
616 537 936 628 795 747 424 422 776 155 070 202"""

common = dict(white_mode="field", white_r=10)
a = dict(common, image=os.path.join(base, "heic", "IMG_5434.png"), disp_scale=4284 / 1200.0,
         white=[[260, 500], [260, 900], [265, 1300], [1000, 500], [1000, 900], [1010, 1300], [600, 280], [850, 280],
                [600, 1330], [850, 1330]],
         cards=[dict(name="flysea_a", codes=SIDE_A, r=40,
                     corners=dict(TL=[418, 1162], TR=[413, 418], BL=[862, 1157], BR=[858, 415]))])
b = dict(common, image=os.path.join(base, "heic", "IMG_5435.png"), disp_scale=5712 / 1600.0,
         white=[[250, 400], [250, 700], [260, 1000], [1300, 400], [1300, 700], [1320, 1000], [700, 330], [1000, 320],
                [700, 1030], [1000, 1020]],
         cards=[dict(name="flysea_b", codes=SIDE_B, r=40,
                     corners=dict(TL=[428, 487], TR=[1140, 452], BL=[445, 910], BR=[1162, 884]))])
json.dump(a, open(os.path.join(base, "cfg_flysea_a.json"), "w", encoding="utf-8"), indent=1)
json.dump(b, open(os.path.join(base, "cfg_flysea_b.json"), "w", encoding="utf-8"), indent=1)
codes = SIDE_A.split() + SIDE_B.split()
print("ok", len(codes), "unique", len(set(codes)), "dups", sorted({c for c in codes if codes.count(c) > 1}))
