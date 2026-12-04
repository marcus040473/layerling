Hi Stefan,

thanks a lot for passing this on, and for the clear analysis, you were spot on.

I changed it like this: a field is only written anew when its text no longer reads as the value, so "0," stays "0,"
and the next digit gives "0,2". A value outside the limits (for example "0" on the way to "0,8" for the height) stays
as typed and is only held within the limits when you leave the field. Diameter, height and gap work that way, and the
X/Y fields of the magnet pocket and the thread insert keep their comma too. There is a test that types "0,1", back to
"0," and on to "0,2".

The offset is fixed as well: the two boxes for diameter and height now sit on one line, even when the left label wraps.

Cheers,
Marcus
