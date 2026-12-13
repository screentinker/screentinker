package com.remotedisplay.player.ui

import android.content.Context
import android.util.AttributeSet
import android.widget.LinearLayout
import com.remotedisplay.player.R

/**
 * A LinearLayout that fills its parent's width up to android:maxWidth. The setup and server-URL
 * screens had fixed 420dp/400dp blocks, wider than a portrait phone (about 411dp on the API 24
 * emulator, less inside the padding), so labels lost their first letters and buttons were cut off
 * (QA pass 3, players-5). LinearLayout itself ignores maxWidth.
 */
class MaxWidthLinearLayout @JvmOverloads constructor(
    context: Context, attrs: AttributeSet? = null, defStyleAttr: Int = 0,
) : LinearLayout(context, attrs, defStyleAttr) {

    private val maxWidthPx: Int

    init {
        val a = context.obtainStyledAttributes(attrs, R.styleable.MaxWidthLinearLayout, defStyleAttr, 0)
        maxWidthPx = a.getDimensionPixelSize(R.styleable.MaxWidthLinearLayout_android_maxWidth, 0)
        a.recycle()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        var spec = widthMeasureSpec
        if (maxWidthPx > 0) {
            val mode = MeasureSpec.getMode(widthMeasureSpec)
            val size = MeasureSpec.getSize(widthMeasureSpec)
            if (mode == MeasureSpec.UNSPECIFIED || size > maxWidthPx) {
                spec = MeasureSpec.makeMeasureSpec(maxWidthPx, if (mode == MeasureSpec.EXACTLY) MeasureSpec.EXACTLY else MeasureSpec.AT_MOST)
            }
        }
        super.onMeasure(spec, heightMeasureSpec)
    }
}
