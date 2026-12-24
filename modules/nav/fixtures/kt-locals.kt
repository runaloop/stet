// tree-fixture: kt-locals
package app

fun outer(items: List<String>): Int {
    val local = items.size
    var count = 0
    for (item in items) {
        count += item.length
    }
    items.forEach { s -> use(s) }
    val (q, r) = pair
    fun nested() = local
    try {
        x()
    } catch (e: Exception) {
        log(e)
    }
    return count + q + r + nested()
}
