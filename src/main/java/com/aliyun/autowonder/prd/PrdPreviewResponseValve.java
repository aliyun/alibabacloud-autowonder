package com.aliyun.autowonder.prd;

import org.apache.catalina.connector.Request;
import org.apache.catalina.connector.Response;
import org.apache.catalina.valves.ValveBase;
import org.apache.coyote.ActionCode;

import javax.servlet.ServletException;
import javax.servlet.http.HttpServletRequest;
import java.io.IOException;

/** Lets preview abort an incomplete response already committed by Tomcat. */
public final class PrdPreviewResponseValve extends ValveBase {
    private static final String ABORT = PrdPreviewResponseValve.class.getName() + ".abort";

    @FunctionalInterface
    private interface Abort {
        void response(IOException cause);
    }

    public PrdPreviewResponseValve() {
        super(true);
    }

    @Override
    public void invoke(Request request, Response response) throws IOException, ServletException {
        if (request.getRequestURI().startsWith("/design-preview/")) {
            Abort abort = cause -> response.getCoyoteResponse().action(ActionCode.CLOSE_NOW, cause);
            request.setAttribute(ABORT, abort);
        }
        getNext().invoke(request, response);
    }

    static void abort(HttpServletRequest request, IOException failure) throws IOException {
        if (!(request.getAttribute(ABORT) instanceof Abort abort)) {
            throw failure;
        }
        abort.response(failure);
    }
}
