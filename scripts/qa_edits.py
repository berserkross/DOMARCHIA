"""Exercise stale form writes against the same manager in two real tabs."""

from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import Select


def check_edits(checks, sample):
    qa, driver = checks.qa, checks.driver
    shadow, wait, rows = checks.shadow, checks.wait, checks.rows
    verified = checks.observed["edits"] = {}

    def passed():
        verified[checks.result["current_stage"]] = True
        checks.passed()

    def value(selector):
        return shadow(selector).get_property("value")

    def fill(selector, text):
        qa.type_shadow(driver, shadow(selector), text, replace=True)
        assert value(selector) == text

    def click(selector):
        qa.click_shadow(driver, selector)

    def named(label):
        qa.click_named(driver, label)

    def visible(selector):
        wait(lambda: rows(selector) and shadow(selector).is_displayed(), selector)

    def save_site(site):
        fill("#editor textarea", site)
        click("#save-blacklist")
        wait(lambda: "黑名单已保存" in shadow("output").text and not shadow("#editor textarea").get_property("readOnly"),
             "save-site")

    def conflict(field):
        selector = "#conflict-" + field
        visible(selector)
        assert "本次未写入" in shadow(selector).text
        return selector

    def manage():
        checks.open_page("/media/top")
        click("#manage")
        visible('#editor [data-command="user:saved-rate"]')

    def button(command, last=False):
        selector = '#editor [data-command="' + command + '"] button'
        choices = rows(selector)
        assert len(choices) == 2
        return choices[-1 if last else 0]

    checks.stage("edit-independent")
    checks.open_page("/media/top")
    checks.settings()
    checks.restore(sample)
    a = driver.current_window_handle
    driver.switch_to.new_window("tab")
    b = driver.current_window_handle
    try:
        checks.open_page("/media/top")
        checks.settings()
        save_site("other.invalid")
        driver.switch_to.window(a)
        checks.save_scope("filter", "first.invalid")
        fill("#scope-exclude", "draft.invalid")
        fill("#backup-json", "draft text")
        assert value("#editor textarea") == "example.invalid"
        driver.switch_to.window(b)
        save_site("newest.invalid")
        # A can save a scope after B saved the blacklist. B can still change
        # its blacklist without overwriting A's scope or refreshing its own.
        driver.switch_to.window(a)
        passed()

        checks.stage("edit-blacklist")
        fill("#editor textarea", "*")
        click("#ack-blacklist")
        click("#save-blacklist")
        conflict("blacklist")
        assert value("#editor textarea") == "*"
        assert not shadow("#ack-blacklist").is_selected() and not shadow("#save-blacklist").is_enabled()
        click("#conflict-blacklist summary")
        assert shadow("#conflict-blacklist pre").text == "newest.invalid"
        driver.switch_to.window(b)
        save_site("newer-still.invalid")
        fill("#editor textarea", "other-draft.invalid")
        driver.switch_to.window(a)
        click("#reload-blacklist")
        wait(lambda: value("#editor textarea") == "newer-still.invalid", "reload-current-blacklist")
        assert value("#scope-exclude") == "draft.invalid" and value("#backup-json") == "draft text"
        assert not shadow("#conflict-blacklist").is_displayed()
        save_site("saved.invalid")
        passed()

        checks.stage("edit-scope")
        driver.switch_to.window(b)
        Select(shadow("#scope-mode")).select_by_value("filter")
        fill("#scope-exclude", "scope-draft.invalid")
        named("保存媒体范围")
        conflict("scope")
        click("#conflict-scope summary")
        assert "first.invalid" in shadow("#conflict-scope pre").text
        driver.execute_script("arguments[0].click()", shadow("#reload-scope"))
        assert value("#scope-exclude") == "scope-draft.invalid"
        assert shadow("#conflict-scope").is_displayed()
        driver.execute_script("arguments[0].scrollIntoView({block:'center'})", shadow("#conflict-scope"))
        checks.screenshot("edit-scope")
        click("#reload-scope")
        wait(lambda: value("#scope-exclude") == "first.invalid", "reload-current-scope")
        assert value("#editor textarea") == "other-draft.invalid"
        checks.save_scope("top")
        checks.open_page("/media/top")
        checks.settings()
        assert value("#editor textarea") == "saved.invalid"
        assert value("#scope-mode") == "top" and value("#scope-exclude") == "first.invalid"
        passed()

        checks.stage("edit-command")
        manage()
        driver.switch_to.window(a)
        manage()
        button("user:inert").click()
        fill("#editor textarea", "void 'draft text'")
        driver.switch_to.window(b)
        button("user:inert").click()
        Select(shadow("#editor select")).select_by_value("page")
        latest = "// saved in another tab\ndocument.body.dataset.executed = '<b>new</b>'"
        fill("#editor textarea", latest)
        named("保存脚本")
        visible('#editor [data-command="user:inert"]')
        driver.switch_to.window(a)
        named("保存脚本")
        conflict("command")
        assert value("#editor textarea") == "void 'draft text'" and value("#editor select") == "sandbox"
        click("#conflict-command summary")
        assert latest in shadow("#conflict-command pre").get_property("textContent")
        assert "page" in shadow("#conflict-command pre").text and not rows("#conflict-command b")
        assert not driver.execute_script("return document.body.dataset.executed")
        driver.execute_script("arguments[0].scrollIntoView({block:'center'})", shadow("#conflict-command"))
        checks.screenshot("edit-command")
        click("#reload-command")
        visible('#editor [data-command="user:inert"]')
        passed()

        checks.stage("edit-delete")
        driver.switch_to.window(b)
        button("user:inert").click()
        assert value("#editor textarea") == latest and value("#editor select") == "page"
        fill("#editor input", "Renamed script")
        named("保存脚本")
        visible('#editor [data-command="user:inert"]')
        driver.switch_to.window(a)
        button("user:inert", last=True).click()
        conflict("command")
        assert "已在别处修改" in shadow("#conflict-command").text
        click("#reload-command")
        wait(lambda: "Renamed script" in shadow("#editor").text, "reload-renamed")
        passed()

        checks.stage("edit-removed")
        button("user:inert").click()
        fill("#editor textarea", "void 'outdated'")
        driver.switch_to.window(b)
        button("user:inert", last=True).click()
        wait(lambda: not rows('#editor [data-command="user:inert"]'), "delete")
        driver.switch_to.window(a)
        named("保存脚本")
        conflict("command")
        assert "已被删除" in shadow("#conflict-command").text and value("#editor textarea") == "void 'outdated'"
        click("#reload-command")
        visible('#editor [data-command="user:saved-rate"]')
        assert not rows('#editor [data-command="user:inert"]')
        passed()

        checks.stage("edit-builtin")
        button("media:rate").click()
        fill("#editor input", "Draft rate")
        driver.switch_to.window(b)
        button("media:rate", last=True).click()
        wait(lambda: button("media:rate", last=True).text == "显示", "hide-rate")
        driver.switch_to.window(a)
        named("保存按钮")
        conflict("command")
        assert value("#editor input") == "Draft rate"
        click("#reload-command")
        visible('#editor [data-command="media:rate"]')
        assert button("media:rate", last=True).text == "显示"
        assert not driver.execute_script("return document.body.dataset.executed")
        passed()

        # Return both tabs to a known registry and exercise invocation as
        # well as saving. Only the local fixture ever sees these commands.
        checks.stage("run-stale")
        checks.open_page("/media/top")
        checks.settings()
        checks.restore(sample)
        checks.open_page("/media/top")
        driver.switch_to.window(b)
        manage()
        button("user:inert").click()
        revised = "document.body.dataset.executed = 'revised'"
        fill("#editor textarea", revised)
        named("保存脚本")
        visible('#editor [data-command="user:inert"]')
        driver.switch_to.window(a)
        named("⚠ Test script")
        wait(lambda: "本次未执行" in shadow("output").text, "stale-before-confirm")
        assert not rows("#confirm") and not driver.execute_script("return document.body.dataset.executed")
        passed()

        checks.stage("run-confirm")
        named("⚠ Test script")
        visible("#confirm pre")
        assert shadow("#confirm pre").text == revised
        driver.switch_to.window(b)
        button("user:inert", last=True).click()
        wait(lambda: not rows('#editor [data-command="user:inert"]'), "delete-during-confirm")
        driver.switch_to.window(a)
        click("#allow")
        wait(lambda: "本次未执行" in shadow("output").text and "Test script" not in shadow("#commands").text,
             "removed-during-confirm")
        assert not rows("#confirm") and not driver.execute_script("return document.body.dataset.executed")
        checks.screenshot("stale-command")
        passed()

        checks.stage("run-reselect")
        click("#terminal")
        fill("#editor textarea", "user:saved-rate")
        driver.switch_to.window(b)
        button("user:saved-rate").click()
        fill('#editor input[type="number"]', "1.75")
        named("保存按钮")
        visible('#editor [data-command="user:saved-rate"]')
        driver.switch_to.window(a)
        named("运行命令")
        wait(lambda: "本次未执行" in shadow("output").text, "stale-terminal")
        assert checks.rates() == [1, 1, 1, 1, 1]
        selected, = [row for row in rows("#commands .row")
                     if row.find_element(By.TAG_NAME, "button").text == "Saved rate"]
        assert selected.find_element(By.CSS_SELECTOR, 'input[type="number"]').get_property("value") == "1.75"
        named("运行命令")
        wait(lambda: "已调整 1 个" in shadow("output").text, "explicit-retry")
        assert checks.rates() == [1.75, 1, 1, 1, 1]
        assert not driver.execute_script("return document.body.dataset.executed")
        passed()
    finally:
        if b in qa.safe_handles(driver):
            driver.switch_to.window(b)
            driver.close()
        driver.switch_to.window(a)
