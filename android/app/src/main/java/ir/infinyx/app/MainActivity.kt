package ir.infinyx.app

import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject

private val Ink=Color(0xFF080B12)
private val Panel=Color(0xFF141B29)
private val Orange=Color(0xFFFF7A1A)
private val Blue=Color(0xFF35B8FF)
private val Purple=Color(0xFF9B78FF)
private val Muted=Color(0xFF9AA8BC)

data class Product(val id:Long,val name:String,val price:Long,val stock:Int,val category:String)
data class Order(val id:String,val customer:String,val amount:Long,var status:String)

class MainActivity:ComponentActivity(){
 override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState);setContent{InfinyxApp()}}
}

@Composable
private fun InfinyxApp(){
 val context= LocalContext.current
 val prefs= remember{context.getSharedPreferences("infinyx_local",Context.MODE_PRIVATE)}
 var products by remember{mutableStateOf(loadProducts(prefs))}
 var orders by remember{mutableStateOf(listOf(Order("RX-1042","مریم احمدی",1250000,"در انتظار تأیید"),Order("RX-1041","علی رضایی",780000,"در حال آماده‌سازی")))}
 var tab by remember{mutableIntStateOf(0)}
 var question by remember{mutableStateOf("")}
 var answer by remember{mutableStateOf("")}
 val store=prefs.getString("store_name","فروشگاه من") ?: "فروشگاه من"
 fun save(list:List<Product>){
  val a=JSONArray()
  list.forEach{p->a.put(JSONObject().put("id",p.id).put("name",p.name).put("price",p.price).put("stock",p.stock).put("category",p.category))}
  prefs.edit().putString("products",a.toString()).apply()
 }
 MaterialTheme(colorScheme=darkColorScheme(primary=Orange,background=Ink,surface=Panel)){
  CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl){
   Column(Modifier.fillMaxSize().background(Ink).padding(14.dp)){
    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
     Column(Modifier.weight(1f)){Text("INFINYX",color=Orange,fontWeight=FontWeight.Black,style=MaterialTheme.typography.headlineSmall);Text(store,color=Muted)}
     Text("نسخه اولیه ۰.۱",color=Blue)
    }
    Spacer(Modifier.height(12.dp))
    Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(4.dp)){
     listOf("خانه","محصولات","سفارش‌ها","فرصت‌ها","دستیار").forEachIndexed{i,s->FilterChip(selected=tab==i,onClick={tab=i},label={Text(s)})}
    }
    Spacer(Modifier.height(12.dp))
    when(tab){
     0->Dashboard(products,orders,store)
     1->ProductsScreen(products,{n,p,s,c->products=products+Product(System.currentTimeMillis(),n,p,s,c);save(products)},{id->products=products.filterNot{it.id==id};save(products)})
     2->OrdersScreen(orders){id->orders=orders.map{if(it.id==id)it.copy(status=if(it.status=="در انتظار تأیید")"در حال آماده‌سازی" else "تحویل‌شده") else it}}
     3->OpportunitiesScreen()
     else->AssistantScreen(question,{question=it},answer,{answer=LocalAssistant.reply(question,products,orders,store)})
    }
    Spacer(Modifier.weight(1f))
    Text("امور مالی: حالت آزمایشی؛ بدون پرداخت واقعی",color=Muted,style=MaterialTheme.typography.labelSmall)
   }
  }
 }
}

@Composable
private fun Dashboard(products:List<Product>,orders:List<Order>,store:String){
 LazyColumn(verticalArrangement=Arrangement.spacedBy(10.dp)){
  item{Text("نمای کلی فروشگاه",color=Color.White,style=MaterialTheme.typography.titleLarge)}
  item{Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){
   Stat("محصولات",products.size.toString(),Orange,Modifier.weight(1f))
   Stat("سفارش‌ها",orders.size.toString(),Blue,Modifier.weight(1f))
   Stat("موجودی کم",products.count{it.stock<5}.toString(),Purple,Modifier.weight(1f))
  }}
  item{CardBox{Text("فروشگاه: "+store,color=Orange);Text("مدیریت محصولات و سفارش‌ها از زبانه‌های بالا انجام می‌شود.",color=Muted)}}
  item{Text("آخرین سفارش‌ها",color=Color.White,fontWeight=FontWeight.Bold)}
  items(orders){OrderItem(it,{})}
 }
}
@Composable private fun Stat(title:String,value:String,accent:Color,modifier:Modifier=Modifier){
 CardBox(modifier){Text(title,color=Muted,style=MaterialTheme.typography.labelSmall);Text(value,color=accent,style=MaterialTheme.typography.headlineMedium,fontWeight=FontWeight.Bold)}
}
@Composable private fun CardBox(modifier:Modifier=Modifier,content:@Composable ColumnScope.()->Unit){
 Surface(color=Panel,shape=RoundedCornerShape(15.dp),modifier=modifier.fillMaxWidth()){Column(Modifier.padding(13.dp),content=content)}
}

@Composable
private fun ProductsScreen(products:List<Product>,add:(String,Long,Int,String)->Unit,remove:(Long)->Unit){
 var name by remember{mutableStateOf("")};var price by remember{mutableStateOf("")};var stock by remember{mutableStateOf("1")};var category by remember{mutableStateOf("عمومی")}
 Column{
  Text("مدیریت محصولات",color=Color.White,style=MaterialTheme.typography.titleLarge)
  OutlinedTextField(name,{name=it},label={Text("نام محصول")},modifier=Modifier.fillMaxWidth())
  OutlinedTextField(price,{price=it.filter(Char::isDigit)},label={Text("قیمت به تومان")},keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number),modifier=Modifier.fillMaxWidth())
  OutlinedTextField(stock,{stock=it.filter(Char::isDigit)},label={Text("موجودی")},keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number),modifier=Modifier.fillMaxWidth())
  OutlinedTextField(category,{category=it},label={Text("دسته‌بندی")},modifier=Modifier.fillMaxWidth())
  Button(onClick={val p=price.toLongOrNull();val s=stock.toIntOrNull();if(name.isNotBlank()&&p!=null&&s!=null){add(name,p,s,category);name="";price="";stock="1"}},modifier=Modifier.fillMaxWidth()){Text("ثبت محصول")}
  LazyColumn(verticalArrangement=Arrangement.spacedBy(7.dp)){
   items(products){p->CardBox{Row(verticalAlignment=Alignment.CenterVertically){
    Column(Modifier.weight(1f)){Text(p.name,color=Color.White,fontWeight=FontWeight.Bold);Text(p.price.toString()+" تومان • موجودی "+p.stock+" • "+p.category,color=Muted)}
    TextButton(onClick={remove(p.id)}){Text("حذف",color=Orange)}
   }}}
  }
 }
}
@Composable
private fun OrdersScreen(orders:List<Order>,advance:(String)->Unit){
 Column{Text("سفارش‌ها",color=Color.White,style=MaterialTheme.typography.titleLarge);Text("وضعیت‌های زیر نمونه محلی هستند.",color=Muted)
  LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){items(orders){o->OrderItem(o){advance(o.id)}}}
 }
}
@Composable private fun OrderItem(o:Order,advance:()->Unit){
 CardBox{Row(verticalAlignment=Alignment.CenterVertically){
  Column(Modifier.weight(1f)){Text(o.id+" • "+o.customer,color=Color.White,fontWeight=FontWeight.Bold);Text(o.amount.toString()+" تومان",color=Blue);Text(o.status,color=Muted)}
  TextButton(onClick=advance){Text("تغییر وضعیت",color=Orange)}
 }}
}
@Composable private fun OpportunitiesScreen(){
 Column(verticalArrangement=Arrangement.spacedBy(10.dp)){
  Text("فرصت‌های خرید و فروش",color=Color.White,style=MaterialTheme.typography.titleLarge)
  CardBox{Text("درخواست تأمین محصول",color=Orange,fontWeight=FontWeight.Bold);Text("خریدار به دنبال کیف دست‌دوز در تعداد محدود است.",color=Color.White)}
  CardBox{Text("فرصت همکاری فروش",color=Blue,fontWeight=FontWeight.Bold);Text("فروشگاهی برای معرفی محصولات مکمل اعلام آمادگی کرده است.",color=Color.White)}
  CardBox{Text("نیازمند پیگیری",color=Purple,fontWeight=FontWeight.Bold);Text("برای سفارش‌های باز، زمان ارسال را با مشتری هماهنگ کن.",color=Color.White)}
  Text("این فرصت‌ها داده نمونه‌اند و از بازار زنده دریافت نشده‌اند.",color=Muted,style=MaterialTheme.typography.labelSmall)
 }
}
@Composable
private fun AssistantScreen(q:String,onQ:(String)->Unit,a:String,ask:()->Unit){
 Column(verticalArrangement=Arrangement.spacedBy(10.dp)){
  Text("دستیار فروشگاه",color=Color.White,style=MaterialTheme.typography.titleLarge)
  Text("پاسخ‌های پایه روی گوشی و بدون سرویس ابری تولید می‌شوند. اتصال مدل هوش مصنوعی ابری هنوز انجام نشده است.",color=Muted)
  OutlinedTextField(q,onQ,label={Text("سؤال درباره محصولات، قیمت، موجودی یا سفارش")},modifier=Modifier.fillMaxWidth(),minLines=3)
  Button(onClick=ask,modifier=Modifier.fillMaxWidth()){Text("دریافت پاسخ")}
  if(a.isNotBlank())CardBox{Text(a,color=Color.White)}
  Text("پاسخ‌ها فعلاً فقط برای فروشنده‌اند؛ پاسخ‌گویی خودکار مشتری فعال نیست.",color=Orange,style=MaterialTheme.typography.labelSmall)
 }
}
private object LocalAssistant{
 fun reply(q:String,products:List<Product>,orders:List<Order>,store:String):String{
  val t=q.trim()
  if(t.isBlank())return "ابتدا سؤال را وارد کن."
  if(t.contains("محصول")||t.contains("قیمت")||t.contains("موجودی")||t.contains("کالا")){
   if(products.isEmpty())return "هنوز محصولی ثبت نشده است."
   return products.joinToString("\n"){ "• "+it.name+": "+it.price+" تومان، موجودی "+it.stock }
  }
  if(t.contains("سفارش")||t.contains("ارسال")||t.contains("خرید")){
   if(orders.isEmpty())return "سفارشی ثبت نشده است."
   return orders.joinToString("\n"){ "• "+it.id+"، "+it.customer+": "+it.status }
  }
  return "من دستیار محلی "+store+" هستم. برای پاسخ دقیق، درباره محصولات یا سفارش‌های ثبت‌شده سؤال کن. مدل ابری هنوز متصل نیست."
 }
}
private fun loadProducts(prefs:android.content.SharedPreferences):List<Product>{
 return try{val a=JSONArray(prefs.getString("products","[]"));(0 until a.length()).map{i->val o=a.getJSONObject(i);Product(o.getLong("id"),o.getString("name"),o.getLong("price"),o.getInt("stock"),o.optString("category","عمومی"))}}catch(_:Exception){emptyList()}
}
