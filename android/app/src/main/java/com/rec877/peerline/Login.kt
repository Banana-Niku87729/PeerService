package com.rec877.peerline

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch

@Composable
fun LoginScreen() {
    val context = LocalContext.current
    var register by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().systemBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 28.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.height(56.dp))
        AsyncImage(R.drawable.logo, null, Modifier.size(84.dp))
        Text("PeerLINE", Modifier.padding(top = 14.dp, bottom = 26.dp), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Store.logoutMessage?.let { Text(it, Modifier.padding(bottom = 16.dp), color = MaterialTheme.colorScheme.error) }
        LoginForm(register)
        TextButton({ register = !register; Store.logoutMessage = null }, Modifier.padding(top = 8.dp)) { Text(if (register) "アカウントを持っている方はログイン" else "新しくアカウントを作る") }
        if (!register) TextButton({ context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("${Api.BASE}/peerline/forgot/form"))) }) { Text("IDまたはパスワードを忘れた方") }
        Text(
            "管理者はトークの内容を閲覧できます。閲覧は、登録後に設定で拒否できます。アイコン・スタンプ・送信した画像と、通話中の音声の一部は、不適切な内容がないか自動で確認するため、外部サービス（Groq）に送信されます。",
            Modifier.padding(vertical = 24.dp).widthIn(max = 420.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
fun LoginForm(register: Boolean, onDone: () -> Unit = {}) {
    val scope = rememberCoroutineScope()
    var id by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var invite by rememberSaveable { mutableStateOf("") }
    var needCode by remember { mutableStateOf(false) }
    var visible by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember(register) { mutableStateOf<String?>(null) }
    val submit = submit@{
        if (busy) return@submit
        if (id.isBlank() || password.isEmpty()) { error = "IDとパスワードを入力してください。"; return@submit }
        busy = true
        error = null
        // 画面が切り替わっても最後まで進むよう、アプリ側で実行する
        val job = Store.scope.launch {
            try { Store.login(id.trim(), password, code.trim(), register, invite.trim()); onDone() } catch (e: Exception) {
                if (e is ApiError && e.twoFactor) needCode = true
                error = if (e is ApiError && e.twoFactor && code.isEmpty()) null else e.userText()
            }
        }
        scope.launch { job.join(); busy = false }
        Unit
    }
    Column(Modifier.widthIn(max = 420.dp).fillMaxWidth()) {
        OutlinedTextField(id, { id = it.take(20) }, Modifier.fillMaxWidth().semantics { contentType = ContentType.Username }, label = { Text("ID") }, singleLine = true,
            supportingText = if (register) { { Text("半角英数字・ハイフン・アンダースコアの3〜20文字") } } else null,
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Ascii, ImeAction.Next))
        OutlinedTextField(password, { password = it.take(128) }, Modifier.fillMaxWidth().padding(top = 8.dp).semantics { contentType = if (register) ContentType.NewPassword else ContentType.Password }, label = { Text("パスワード") }, singleLine = true,
            supportingText = if (register) { { Text("8文字以上") } } else null,
            visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
            trailingIcon = { IconButton({ visible = !visible }) { Icon(if (visible) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility, if (visible) "パスワードを隠す" else "パスワードを表示") } },
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Password, if (register) ImeAction.Next else ImeAction.Go), keyboardActions = KeyboardActions(onGo = { submit() }))
        if (register) OutlinedTextField(invite, { invite = it.take(20) }, Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text("招待コード") }, singleLine = true,
            supportingText = { Text("登録には、コードを発行できる人からもらった招待コードが必要です") },
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Characters, false, KeyboardType.Ascii, ImeAction.Go), keyboardActions = KeyboardActions(onGo = { submit() }))
        if (needCode && !register) OutlinedTextField(code, { code = it.take(20) }, Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text("2段階認証のコード") }, singleLine = true,
            supportingText = { Text("認証アプリの6桁のコード、またはバックアップコード") },
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Ascii, ImeAction.Go), keyboardActions = KeyboardActions(onGo = { submit() }))
        error?.let { Text(it, Modifier.padding(top = 10.dp), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
        Button({ submit() }, Modifier.fillMaxWidth().padding(top = 18.dp).heightIn(min = 52.dp), enabled = !busy) { Text(if (busy) "お待ちください…" else if (register) "登録する" else "ログイン") }
    }
}
