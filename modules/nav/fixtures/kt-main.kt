// tree-fixture: kt-main
package app

import app.util.Helper
import app.util.*
import kotlin.math.abs as absolute

data class Greeter(val name: String) {
    fun greet(): String = "hello $name"
}

object Registry {
    val all = mutableListOf<String>()
}

fun build(name: String): Greeter = Greeter(name)

class Service(private val greeter: Greeter) {
    fun run(): String = greeter.greet() + build("x").greet()
}
