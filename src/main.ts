import { createApp } from "vue";
import App from "./App.vue";
import { auth } from "./box";
import "./style.css";

const app = createApp(App);
app.onUnmount(auth.trackActivity());
app.mount("#app");
